import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import type WebSocket from 'ws';
import { CameraHubService } from '../devices/camera-hub.service';
import { SecurityAlert } from './security-alert.model';
import {
  THREAT_KIND_LABEL,
  THREAT_KINDS,
  type ThreatKind,
} from './threat-detector';

/** Una misma sesión no genera otra alerta en este lapso: se actualiza la que hay. */
const SAME_INCIDENT_MS = 90_000;
/** La foto no puede atrasar la alerta: se manda primero y la foto llega después. */
const PHOTO_TIMEOUT_MS = 3000;
/** Alertas sin atender que ve una pestaña nueva al conectarse. */
const SNAPSHOT_HOURS = 24;

export type AlertSource = 'jarvis' | 'keyword';

export interface RaiseAlertInput {
  sessionKey: string | null;
  kind: ThreatKind;
  quote: string;
  description?: string | null;
  source: AlertSource;
}

/** Forma pública (sin la foto: se pide aparte por `/alerts/:id/photo`). */
export interface SecurityAlertView {
  id: number;
  kind: ThreatKind;
  title: string;
  quote: string;
  description: string | null;
  source: AlertSource;
  hasPhoto: boolean;
  occurredAt: string;
  acknowledgedAt: string | null;
}

export type AlertServerMessage =
  | { type: 'alert.snapshot'; alerts: SecurityAlertView[] }
  | { type: 'alert.new'; alert: SecurityAlertView }
  | { type: 'alert.update'; alert: SecurityAlertView };

/**
 * Alertas de amenaza en la puerta: se guardan con foto de la cámara y se
 * empujan al instante a todas las pestañas abiertas de la app (`/alerts`).
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);
  private readonly viewers = new Set<WebSocket>();
  /** Última alerta por sesión del timbre, para no duplicar el mismo incidente. */
  private readonly recentBySession = new Map<
    string,
    { id: number; at: number }
  >();

  constructor(
    @InjectModel(SecurityAlert)
    private readonly alertModel: typeof SecurityAlert,
    private readonly cameraHub: CameraHubService,
  ) {}

  /**
   * Registra una amenaza. Devuelve en cuanto la alerta está guardada y
   * enviada; la foto se toma en paralelo y llega como `alert.update`.
   */
  async raise(input: RaiseAlertInput): Promise<SecurityAlertView> {
    const quote = input.quote.trim().slice(0, 500) || 'Amenaza en la puerta';
    const description = input.description?.trim().slice(0, 1000) || null;
    const kind = THREAT_KINDS.includes(input.kind) ? input.kind : 'other';

    const existing = await this.findSameIncident(input.sessionKey);
    if (existing) {
      // Mismo visitante, misma visita: se completa la alerta que ya sonó.
      if (!existing.quote.includes(quote)) {
        existing.quote = `${existing.quote}\n${quote}`.slice(-1000);
      }
      if (description) {
        existing.description = description;
      }
      if (input.source === 'jarvis') {
        existing.source = 'jarvis';
        existing.kind = kind;
      }
      await existing.save();
      const view = this.toView(existing);
      this.broadcast({ type: 'alert.update', alert: view });
      return view;
    }

    const alert = await this.alertModel.create({
      kind,
      quote,
      description,
      source: input.source,
      sessionKey: input.sessionKey,
    });
    if (input.sessionKey) {
      this.recentBySession.set(input.sessionKey, {
        id: alert.id,
        at: Date.now(),
      });
    }
    this.logger.warn(
      `ALERTA ${alert.id} (${kind}, ${input.source}): "${quote}"`,
    );

    const view = this.toView(alert);
    this.broadcast({ type: 'alert.new', alert: view });
    void this.attachPhoto(alert.id);
    return view;
  }

  async list(
    limit = 30,
    unacknowledgedOnly = false,
  ): Promise<SecurityAlertView[]> {
    const rows = await this.alertModel.findAll({
      attributes: { exclude: ['photo'] },
      where: unacknowledgedOnly ? { acknowledgedAt: null } : undefined,
      order: [['occurredAt', 'DESC']],
      limit: Math.min(Math.max(limit, 1), 100),
    });
    const withPhoto = await this.idsWithPhoto(rows.map((row) => row.id));
    return rows.map((row) => this.toView(row, withPhoto.has(row.id)));
  }

  /** Alertas de las últimas `hours` horas (para las tools de Jarvis). */
  async recent(hours: number): Promise<SecurityAlertView[]> {
    const rows = await this.alertModel.findAll({
      attributes: { exclude: ['photo'] },
      where: {
        occurredAt: { [Op.gte]: new Date(Date.now() - hours * 3_600_000) },
      },
      order: [['occurredAt', 'DESC']],
      limit: 20,
    });
    const withPhoto = await this.idsWithPhoto(rows.map((row) => row.id));
    return rows.map((row) => this.toView(row, withPhoto.has(row.id)));
  }

  async photo(id: number): Promise<Buffer> {
    const row = await this.alertModel.findByPk(id, {
      attributes: ['id', 'photo'],
    });
    if (!row?.photo) {
      throw new NotFoundException('La alerta no tiene foto');
    }
    return row.photo;
  }

  async acknowledge(
    id: number,
    personId: number | null,
  ): Promise<SecurityAlertView> {
    const row = await this.alertModel.findByPk(id, {
      attributes: { exclude: ['photo'] },
    });
    if (!row) {
      throw new NotFoundException('Alerta no encontrada');
    }
    if (!row.acknowledgedAt) {
      row.acknowledgedAt = new Date();
      row.acknowledgedByPersonId = personId;
      await row.save();
    }
    const withPhoto = await this.idsWithPhoto([row.id]);
    const view = this.toView(row, withPhoto.has(row.id));
    this.broadcast({ type: 'alert.update', alert: view });
    return view;
  }

  // ---------------------------------------------------------------------------
  // Pestañas de la app (WS /alerts)
  // ---------------------------------------------------------------------------

  async addViewer(client: WebSocket): Promise<void> {
    this.viewers.add(client);
    const since = new Date(Date.now() - SNAPSHOT_HOURS * 3_600_000);
    const rows = await this.alertModel.findAll({
      attributes: { exclude: ['photo'] },
      where: { acknowledgedAt: null, occurredAt: { [Op.gte]: since } },
      order: [['occurredAt', 'DESC']],
      limit: 10,
    });
    const withPhoto = await this.idsWithPhoto(rows.map((row) => row.id));
    this.sendTo(client, {
      type: 'alert.snapshot',
      alerts: rows.map((row) => this.toView(row, withPhoto.has(row.id))),
    });
  }

  removeViewer(client: WebSocket): void {
    this.viewers.delete(client);
  }

  hasViewers(): boolean {
    return this.viewers.size > 0;
  }

  // ---------------------------------------------------------------------------

  private async findSameIncident(
    sessionKey: string | null,
  ): Promise<SecurityAlert | null> {
    if (!sessionKey) {
      return null;
    }
    const recent = this.recentBySession.get(sessionKey);
    if (!recent || Date.now() - recent.at > SAME_INCIDENT_MS) {
      return null;
    }
    recent.at = Date.now();
    return this.alertModel.findByPk(recent.id, {
      attributes: { exclude: ['photo'] },
    });
  }

  private async attachPhoto(id: number): Promise<void> {
    try {
      const frame = await this.cameraHub.captureFrame(PHOTO_TIMEOUT_MS);
      if (!frame) {
        this.logger.warn(`Alerta ${id}: sin cámara en línea, va sin foto`);
        return;
      }
      await this.alertModel.update({ photo: frame.jpeg }, { where: { id } });
      const row = await this.alertModel.findByPk(id, {
        attributes: { exclude: ['photo'] },
      });
      if (row) {
        this.broadcast({ type: 'alert.update', alert: this.toView(row, true) });
      }
    } catch (error) {
      this.logger.warn(
        `Alerta ${id}: no se pudo tomar la foto: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Qué alertas tienen foto, sin cargar los JPEG. */
  private async idsWithPhoto(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) {
      return new Set();
    }
    const rows = await this.alertModel.findAll({
      attributes: ['id'],
      where: { id: ids, photo: { [Op.ne]: null } },
    });
    return new Set(rows.map((row) => row.id));
  }

  private toView(row: SecurityAlert, hasPhoto = false): SecurityAlertView {
    const kind = (THREAT_KINDS as readonly string[]).includes(row.kind)
      ? (row.kind as ThreatKind)
      : 'other';
    return {
      id: row.id,
      kind,
      title: THREAT_KIND_LABEL[kind],
      quote: row.quote,
      description: row.description,
      source: row.source === 'jarvis' ? 'jarvis' : 'keyword',
      hasPhoto,
      occurredAt: new Date(row.occurredAt).toISOString(),
      acknowledgedAt: row.acknowledgedAt
        ? new Date(row.acknowledgedAt).toISOString()
        : null,
    };
  }

  private broadcast(message: AlertServerMessage): void {
    for (const viewer of this.viewers) {
      this.sendTo(viewer, message);
    }
  }

  private sendTo(client: WebSocket, message: AlertServerMessage): void {
    if (client.readyState === client.OPEN) {
      client.send(JSON.stringify(message));
    }
  }
}
