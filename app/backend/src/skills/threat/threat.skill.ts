import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AlertsService } from '../../alerts/alerts.service';
import { THREAT_KINDS, type ThreatKind } from '../../alerts/threat-detector';
import { DoorService } from '../../door/door.service';
import type {
  RealtimeFunctionTool,
  Skill,
  ToolExecutionContext,
} from '../skill.interface';

/** Lo que Jarvis le dice al visitante tras reportar la amenaza. */
const FIRM_RESPONSE =
  'La alerta ya se envió a la casa con foto. Contesta AHORA al visitante, firme y sin titubear, en una o dos frases: ' +
  'que no lo vas a dejar entrar, que si sigue así vas a llamar a la policía y que su imagen y lo que dice ya quedaron grabados. ' +
  'No discutas, no negocies, no preguntes nada más y no llames al dueño con call_owner: ya fue avisado. ' +
  'Si vuelve a amenazar, repite la advertencia en una frase.';

/**
 * Amenazas en la puerta: el agente del timbre la reporta en cuanto la oye
 * (`report_threat`) y la casa recibe una alerta distinta al timbre normal,
 * con foto. Además se asegura la puerta.
 */
@Injectable()
export class ThreatSkill implements Skill {
  readonly name = 'threat';
  private readonly logger = new Logger(ThreatSkill.name);

  constructor(
    private readonly alerts: AlertsService,
    private readonly door: DoorService,
  ) {}

  getTools(): RealtimeFunctionTool[] {
    return [
      {
        type: 'function',
        name: 'report_threat',
        description:
          'Doorbell only. Call IMMEDIATELY, before answering, when the visitor threatens violence, mentions a weapon or shooting ("voy a balacear", "traigo pistola", "te voy a matar"), threatens to break in or force the door, or acts dangerously. Sends an urgent security alert with a camera photo to the house and locks the door. Do not call call_owner for threats.',
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: [...THREAT_KINDS],
              description:
                'weapon (weapon or shooting), violence (threat to hurt or kill), break_in (forcing the door or entering by force), other',
            },
            quote: {
              type: 'string',
              description:
                'What the visitor said, in Spanish, as close to literal as possible',
            },
            description: {
              type: 'string',
              description:
                'Short Spanish description for the owner: who the visitor said they are, how they act, what they want',
            },
          },
          required: ['kind', 'quote'],
        },
      },
    ];
  }

  supports(toolName: string): boolean {
    return toolName === 'report_threat';
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown> {
    if (toolName !== 'report_threat') {
      throw new Error(`Unsupported threat tool: ${toolName}`);
    }
    if (context?.mode !== 'doorbell') {
      throw new BadRequestException(
        'report_threat is only available from the doorbell',
      );
    }
    const quote = typeof args.quote === 'string' ? args.quote : '';
    if (!quote.trim()) {
      throw new BadRequestException('quote is required');
    }
    const kind = THREAT_KINDS.includes(args.kind as ThreatKind)
      ? (args.kind as ThreatKind)
      : 'other';

    const alert = await this.alerts.raise({
      sessionKey: context.sessionKey,
      kind,
      quote,
      description:
        typeof args.description === 'string' ? args.description : null,
      source: 'jarvis',
    });

    // Asegurar la puerta no debe atrasar la respuesta al visitante.
    const deviceId = this.door.resolveDeviceId(context.sessionKey);
    if (deviceId !== null) {
      void this.door.secure(deviceId).catch((error: unknown) => {
        this.logger.warn(
          `No se pudo asegurar la puerta tras la alerta ${alert.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }

    return {
      alertSent: true,
      alertId: alert.id,
      doorLocked: deviceId !== null,
      message: FIRM_RESPONSE,
    };
  }
}
