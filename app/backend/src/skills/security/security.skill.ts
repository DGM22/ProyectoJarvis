import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertsService } from '../../alerts/alerts.service';
import { DoorVisionService } from '../../alerts/door-vision.service';
import { ConsultService } from '../../consult/consult.service';
import { CameraHubService } from '../../devices/camera-hub.service';
import { DoorService } from '../../door/door.service';
import { AttentionService } from '../../home/attention.service';
import {
  InteractionsService,
  type HistoryFilter,
} from '../../home/interactions.service';
import type {
  RealtimeFunctionTool,
  Skill,
  ToolExecutionContext,
} from '../skill.interface';

const EVENT_FILTERS: readonly HistoryFilter[] = [
  'all',
  'recognized',
  'unrecognized',
  'missed',
  'door_opened',
];
const MAX_HOURS = 24 * 7;
const MAX_EVENTS = 20;

/**
 * Lo que la gente de la casa le pregunta a Jarvis sobre la seguridad: cómo
 * está todo ahora (`security_status`), qué pasó en la puerta
 * (`security_recent_events`) y qué se ve en la cámara en este instante
 * (`look_at_door`). Nunca se publica al visitante del timbre.
 */
@Injectable()
export class SecuritySkill implements Skill {
  readonly name = 'security';

  constructor(
    private readonly door: DoorService,
    private readonly cameraHub: CameraHubService,
    private readonly consultService: ConsultService,
    private readonly attention: AttentionService,
    private readonly interactions: InteractionsService,
    private readonly configService: ConfigService,
    private readonly alerts: AlertsService,
    private readonly vision: DoorVisionService,
  ) {}

  getTools(): RealtimeFunctionTool[] {
    return [
      {
        type: 'function',
        name: 'security_status',
        description:
          "Current security state of the house: door state (open/closed and whether the device confirmed it), door camera online, someone talking at the doorbell right now, unattended threat alerts, attention mode and today's visit counters.",
        parameters: { type: 'object', properties: {} },
      },
      {
        type: 'function',
        name: 'security_recent_events',
        description:
          'Recent door events from the history: who rang, face recognitions (and failed ones), when the door was opened, missed calls, and threat alerts. Use for "¿quién vino hoy?", "¿ha habido actividad en el timbre?", "¿se abrió la puerta?", "¿hubo intentos fallidos?".',
        parameters: {
          type: 'object',
          properties: {
            hours: {
              type: 'integer',
              description: 'How many hours back to look (default 24, max 168)',
            },
            filter: {
              type: 'string',
              enum: [...EVENT_FILTERS],
              description:
                'all, recognized (face matched), unrecognized (face did not match), missed (nobody answered), door_opened',
            },
          },
        },
      },
      {
        type: 'function',
        name: 'look_at_door',
        description:
          'Take a photo with the door camera right now and describe what is seen: whether someone is at the door, how many, what they look like and what they carry. Use for "¿hay alguien en el timbre?", "¿quién está afuera?", "¿qué se ve en la cámara?". Takes a few seconds: say "déjame ver" first.',
        parameters: {
          type: 'object',
          properties: {
            question: {
              type: 'string',
              description:
                'Optional specific question about the image in Spanish (e.g. "¿trae un paquete?")',
            },
          },
        },
      },
    ];
  }

  supports(toolName: string): boolean {
    return (
      toolName === 'security_status' ||
      toolName === 'security_recent_events' ||
      toolName === 'look_at_door'
    );
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown> {
    if (context?.channel !== 'web' || context.mode === 'doorbell') {
      throw new BadRequestException(
        `${toolName} is only available from the app`,
      );
    }

    if (toolName === 'look_at_door') {
      const look = await this.vision.look(
        typeof args.question === 'string' ? args.question : undefined,
      );
      return {
        ...look,
        capturedAt: look.capturedAt ? this.formatTime(look.capturedAt) : null,
        someoneTalkingAtDoorbell: this.consultService.listActive().length > 0,
      };
    }

    if (toolName === 'security_status') {
      const [attention, today, pendingAlerts] = await Promise.all([
        this.attention.get(),
        this.interactions.summary(this.timezone()),
        this.alerts.list(5, true),
      ]);
      const doors = this.door.listStatus();
      return {
        doors: doors.map((status) => ({
          ...status,
          since: this.formatTime(status.since),
          lastOpenedAt: status.lastOpenedAt
            ? this.formatTime(status.lastOpenedAt)
            : null,
        })),
        doorOnline: doors.length > 0,
        cameraOnline: this.cameraHub.onlineCameraIds().length > 0,
        waitingAtDoor: this.consultService.listActive().map((consult) => ({
          consultId: consult.id,
          status: consult.status,
          summary: consult.visitorSummary,
        })),
        unattendedThreatAlerts: pendingAlerts.map((alert) =>
          this.alertSummary(alert),
        ),
        attentionMode: attention.mode,
        today: {
          ...today,
          lastVisitAt: today.lastVisitAt
            ? this.formatTime(today.lastVisitAt)
            : null,
        },
      };
    }

    if (toolName === 'security_recent_events') {
      const hours = this.clampHours(args.hours);
      const filter =
        typeof args.filter === 'string' &&
        EVENT_FILTERS.includes(args.filter as HistoryFilter)
          ? (args.filter as HistoryFilter)
          : 'all';
      const [events, alerts] = await Promise.all([
        this.interactions.history({
          limit: MAX_EVENTS,
          since: new Date(Date.now() - hours * 3_600_000),
          filter,
        }),
        this.alerts.recent(hours),
      ]);
      return {
        hours,
        filter,
        threatAlerts: alerts.map((alert) => this.alertSummary(alert)),
        count: events.length,
        events: events.map((event) => ({
          at: this.formatTime(event.occurredAt),
          reason: event.reason,
          handledBy: event.handledByAi ? 'jarvis' : 'casa',
          recognition: event.recognition,
          doorOpened: event.doorOpened,
          ownerCalled: event.notifications.length > 0,
          ownerAnswered: event.notifications.some((n) => n.response === 'open'),
          errors: event.errors,
          // El transcript completo es largo: el modelo solo necesita la idea.
          conversation: event.transcript
            ? event.transcript.slice(0, 400)
            : null,
        })),
      };
    }

    throw new Error(`Unsupported security tool: ${toolName}`);
  }

  private alertSummary(alert: {
    title: string;
    quote: string;
    description: string | null;
    occurredAt: string;
    acknowledgedAt: string | null;
  }) {
    return {
      at: this.formatTime(alert.occurredAt),
      type: alert.title,
      said: alert.quote,
      description: alert.description,
      seenByHouse: alert.acknowledgedAt !== null,
    };
  }

  private clampHours(value: unknown): number {
    const hours = typeof value === 'number' ? Math.round(value) : 24;
    return Number.isFinite(hours)
      ? Math.min(MAX_HOURS, Math.max(1, hours))
      : 24;
  }

  private timezone(): string {
    return (
      this.configService.get<string>('app.timezone') ?? 'America/Mexico_City'
    );
  }

  private formatTime(iso: string): string {
    return new Date(iso).toLocaleString('es-MX', {
      timeZone: this.timezone(),
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}
