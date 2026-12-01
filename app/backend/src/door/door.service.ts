import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

export type DoorState = 'open' | 'closed' | 'unknown';

/**
 * De dónde sale el estado: `contact` (sensor magnético, la puerta real),
 * `servo` (el firmware reporta la posición del servo) o `assumed` (firmware
 * viejo que no reporta: se supone por el tiempo que se mandó abrir).
 */
export type DoorStateSource = 'contact' | 'servo' | 'assumed';

export type DoorCommand =
  { type: 'door.open'; holdMs: number } | { type: 'door.close' };

export interface DoorStatus {
  deviceId: number;
  state: DoorState;
  source: DoorStateSource;
  /** true si el estado lo reportó el dispositivo (no es supuesto). */
  confirmed: boolean;
  since: string;
  lastOpenedAt: string | null;
}

export interface SecureDoorResult {
  deviceId: number;
  /** Se mandó la orden de cerrar (la puerta no estaba cerrada o no se sabía). */
  closeSent: boolean;
  /** El dispositivo confirmó que quedó cerrada. */
  verifiedClosed: boolean;
  status: DoorStatus;
}

/** La puerta no confirmó el cierre después de abrirse. */
export interface DoorAlert {
  type: 'not_closed';
  deviceId: number;
  openSince: string;
}

interface DoorEntry {
  deviceId: number;
  sessionKey: string;
  send: (command: DoorCommand) => boolean;
  /** Placa dedicada con sensor magnético (`door_contact`): manda sobre las demás. */
  contact: boolean;
  state: DoorState;
  source: DoorStateSource;
  changedAt: number;
  lastOpenedAt: number | null;
  closeCheck: NodeJS.Timeout | null;
  waiters: Array<(state: DoorState) => void>;
}

/** Margen tras `holdMs` para que el servo regrese antes de validar el cierre. */
export const CLOSE_GRACE_MS = 2500;
/** Cuánto se espera la confirmación de `door.close`. */
export const CLOSE_CONFIRM_MS = 3000;

/**
 * Puerta de cada ESP32 conectado: manda abrir/cerrar, lleva el estado que
 * reporta el dispositivo y valida que la puerta quede cerrada después de
 * cada apertura. Si no se confirma el cierre, avisa a los listeners.
 */
@Injectable()
export class DoorService implements OnModuleDestroy {
  private readonly logger = new Logger(DoorService.name);
  private readonly doors = new Map<number, DoorEntry>();
  private readonly listeners = new Set<(alert: DoorAlert) => void>();

  /** El dispositivo se conectó: desde aquí se le pueden mandar órdenes. */
  attach(
    deviceId: number,
    sessionKey: string,
    send: (command: DoorCommand) => boolean,
    contact = false,
  ): void {
    this.detach(deviceId);
    this.doors.set(deviceId, {
      deviceId,
      sessionKey,
      send,
      contact,
      // El firmware arranca con el servo cerrado, pero hasta que lo reporte no se sabe.
      state: 'unknown',
      source: 'assumed',
      changedAt: Date.now(),
      lastOpenedAt: null,
      closeCheck: null,
      waiters: [],
    });
  }

  /** @param sessionKey Si se da, solo suelta la conexión que coincide. */
  detach(deviceId: number, sessionKey?: string): void {
    const entry = this.doors.get(deviceId);
    if (!entry || (sessionKey && entry.sessionKey !== sessionKey)) {
      return;
    }
    this.clearCloseCheck(entry);
    this.resolveWaiters(entry);
    this.doors.delete(deviceId);
  }

  /** Estado reportado por el dispositivo (`door.state` o telemetría del sensor). */
  report(
    deviceId: number,
    state: 'open' | 'closed',
    source: 'contact' | 'servo',
  ): void {
    const entry = this.doors.get(deviceId);
    if (!entry) {
      return;
    }
    // Con sensor magnético instalado, la posición del servo ya no manda.
    if (source === 'servo' && entry.source === 'contact') {
      return;
    }
    const now = Date.now();
    if (state === 'open' && entry.state !== 'open') {
      entry.lastOpenedAt = now;
    }
    if (entry.state !== state || entry.source !== source) {
      entry.changedAt = now;
    }
    entry.state = state;
    entry.source = source;
    if (state === 'closed') {
      this.clearCloseCheck(entry);
      this.resolveWaiters(entry);
    }
  }

  /**
   * Abre la puerta `holdMs` ms y programa la validación del cierre.
   *
   * @returns `false` si el dispositivo no está conectado.
   */
  open(deviceId: number, holdMs: number): boolean {
    const entry = this.doors.get(deviceId);
    if (!entry || !entry.send({ type: 'door.open', holdMs })) {
      return false;
    }
    const now = Date.now();
    entry.lastOpenedAt = now;
    if (entry.source === 'assumed' || entry.state !== 'open') {
      entry.state = 'open';
      entry.changedAt = now;
    }
    this.logger.log(`Door ${deviceId} open (${holdMs} ms)`);

    this.clearCloseCheck(entry);
    entry.closeCheck = setTimeout(() => {
      entry.closeCheck = null;
      void this.validateClosed(deviceId);
    }, holdMs + CLOSE_GRACE_MS);
    return true;
  }

  /**
   * Asegura la puerta: si no está confirmada como cerrada manda `door.close`
   * y espera la confirmación del dispositivo.
   */
  async secure(deviceId: number): Promise<SecureDoorResult | null> {
    const entry = this.doors.get(deviceId);
    if (!entry) {
      return null;
    }
    if (entry.state === 'closed' && entry.source !== 'assumed') {
      return {
        deviceId,
        closeSent: false,
        verifiedClosed: true,
        status: this.toStatus(entry),
      };
    }

    const closeSent = entry.send({ type: 'door.close' });
    if (!closeSent) {
      return {
        deviceId,
        closeSent,
        verifiedClosed: false,
        status: this.toStatus(entry),
      };
    }
    this.clearCloseCheck(entry);
    const state = await this.waitForClosed(entry);
    if (entry.source === 'assumed' && this.doors.get(deviceId) === entry) {
      // Firmware sin reporte: el servo obedece la orden, pero nadie lo confirma.
      entry.state = 'closed';
      entry.changedAt = Date.now();
    }
    return {
      deviceId,
      closeSent,
      verifiedClosed: state === 'closed' && entry.source !== 'assumed',
      status: this.toStatus(entry),
    };
  }

  status(deviceId: number): DoorStatus | null {
    const entry = this.doors.get(deviceId);
    return entry ? this.toStatus(entry) : null;
  }

  listStatus(): DoorStatus[] {
    return [...this.doors.values()].map((entry) => this.toStatus(entry));
  }

  /**
   * La puerta a la que van todas las órdenes (rostro, app, Jarvis, alerta): el
   * detector de puerta, la placa con el servo de la chapa y el sensor magnético.
   * Es la única que se registra en este servicio, así que abrir o cerrar con el
   * id de cualquier otra placa (timbre, cámara) falla en vez de mover otro servo.
   *
   * @param sessionKey Se acepta por compatibilidad: la sesión del timbre ya no
   *   decide qué servo se mueve.
   * @returns `null` si el detector no está conectado.
   */
  resolveDeviceId(sessionKey?: string | null): number | null {
    void sessionKey;
    for (const entry of this.doors.values()) {
      if (entry.contact) {
        return entry.deviceId;
      }
    }
    return null;
  }

  addAlertListener(listener: (alert: DoorAlert) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onModuleDestroy(): void {
    for (const entry of this.doors.values()) {
      this.clearCloseCheck(entry);
      this.resolveWaiters(entry);
    }
    this.doors.clear();
  }

  /** Tras una apertura: si no quedó cerrada, reintenta cerrar y si no, alerta. */
  private async validateClosed(deviceId: number): Promise<void> {
    const entry = this.doors.get(deviceId);
    if (!entry || entry.state === 'closed') {
      return;
    }
    if (entry.source === 'assumed') {
      // Sin reporte del firmware no hay forma de validar: se da por cerrada.
      entry.state = 'closed';
      entry.changedAt = Date.now();
      this.logger.warn(
        `Door ${deviceId} close not verifiable (firmware does not report door.state)`,
      );
      return;
    }

    const openSince = new Date(entry.changedAt).toISOString();
    this.logger.warn(
      `Door ${deviceId} still ${entry.state} after hold; sending door.close`,
    );
    const result = await this.secure(deviceId);
    if (result?.verifiedClosed) {
      return;
    }
    this.logger.error(`Door ${deviceId} did not confirm close`);
    for (const listener of this.listeners) {
      try {
        listener({ type: 'not_closed', deviceId, openSince });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Door alert listener failed: ${message}`);
      }
    }
  }

  private waitForClosed(entry: DoorEntry): Promise<DoorState> {
    if (entry.state === 'closed' && entry.source !== 'assumed') {
      return Promise.resolve(entry.state);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        entry.waiters = entry.waiters.filter((waiter) => waiter !== done);
        resolve(entry.state);
      }, CLOSE_CONFIRM_MS);
      const done = (state: DoorState) => {
        clearTimeout(timer);
        resolve(state);
      };
      entry.waiters.push(done);
    });
  }

  private resolveWaiters(entry: DoorEntry): void {
    const waiters = entry.waiters;
    entry.waiters = [];
    for (const waiter of waiters) {
      waiter(entry.state);
    }
  }

  private clearCloseCheck(entry: DoorEntry): void {
    if (entry.closeCheck) {
      clearTimeout(entry.closeCheck);
      entry.closeCheck = null;
    }
  }

  private toStatus(entry: DoorEntry): DoorStatus {
    return {
      deviceId: entry.deviceId,
      state: entry.state,
      source: entry.source,
      confirmed: entry.source !== 'assumed',
      since: new Date(entry.changedAt).toISOString(),
      lastOpenedAt: entry.lastOpenedAt
        ? new Date(entry.lastOpenedAt).toISOString()
        : null,
    };
  }
}
