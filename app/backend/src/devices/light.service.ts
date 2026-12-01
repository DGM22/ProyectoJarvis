import { Injectable, Logger } from '@nestjs/common';

/**
 * Luz de la cámara (detector de luz / fotoresistor): solo se permite encender
 * mientras hay una llamada con Jarvis, para no gastar luz todo el día. El
 * firmware decide cuánta prender según qué tan oscuro esté; aquí solo se le
 * dice si puede (`light.set on`) o no.
 */
@Injectable()
export class LightService {
  private readonly logger = new Logger(LightService.name);
  private readonly lights = new Map<number, (on: boolean) => boolean>();
  private readonly calls = new Set<string>();

  /** Un detector de luz se conectó: se le manda el estado actual. */
  attach(deviceId: number, send: (on: boolean) => boolean): void {
    this.lights.set(deviceId, send);
    send(this.isOn());
  }

  detach(deviceId: number, send?: (on: boolean) => boolean): void {
    if (send && this.lights.get(deviceId) !== send) {
      return;
    }
    this.lights.delete(deviceId);
  }

  /** Empezó una llamada con Jarvis (`sessionKey` de la conexión del timbre). */
  callStarted(sessionKey: string): void {
    const wasOn = this.isOn();
    this.calls.add(sessionKey);
    if (!wasOn) {
      this.broadcast(true);
    }
  }

  /** Terminó una llamada; la luz se apaga al terminar la última. */
  callEnded(sessionKey: string): void {
    if (!this.calls.delete(sessionKey) || this.isOn()) {
      return;
    }
    this.broadcast(false);
  }

  /** Hay al menos una llamada en curso. */
  isOn(): boolean {
    return this.calls.size > 0;
  }

  private broadcast(on: boolean): void {
    if (this.lights.size > 0) {
      this.logger.log(`Camera light ${on ? 'allowed (call started)' : 'off (no calls)'}`);
    }
    for (const send of this.lights.values()) {
      send(on);
    }
  }
}
