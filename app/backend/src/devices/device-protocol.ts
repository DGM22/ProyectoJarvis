/**
 * Protocolo de control JSON entre NestJS y el ESP32 (canal texto del WS).
 * El audio PCM16LE 16 kHz mono viaja como frames binarios en el mismo socket.
 */

export type DeviceDisplayState =
  'idle' | 'connecting' | 'listening' | 'speaking' | 'error';

/** Qué disparó la sesión: wake word, botón físico (timbre) o llamada desde la app. */
export type DeviceSessionReason = 'wake' | 'button' | 'inbound';

export type DeviceToServerMessage =
  | {
      type: 'hello';
      firmwareVersion?: string;
      capabilities?: string[];
    }
  | {
      type: 'session.request';
      reason: DeviceSessionReason;
      voice?: string;
      /** Interacción que el ESP32 ya creó en la API Flask al picar el botón. */
      id_interaccion?: number;
    }
  | {
      type: 'session.end';
      reason?: string;
    }
  | {
      /** Posición del servo de la puerta: se manda al cambiar y tras `hello`. */
      type: 'door.state';
      state: 'open' | 'closed';
    }
  | {
      /**
       * `door_contact` (1 = abierta, 0 = cerrada) alimenta el estado de la puerta;
       * `light_level` (0 = oscuro, 1023 = mucha luz) es el fotoresistor.
       */
      type: 'telemetry';
      sensor: string;
      value: number;
      unit?: string;
      ts?: number;
    };

export type ServerToDeviceMessage =
  | {
      type: 'hello.ack';
      deviceId: number;
      name: string;
      serverTime: string;
    }
  | {
      type: 'session.ready';
      reason: DeviceSessionReason;
    }
  | {
      type: 'session.end';
      reason: string;
    }
  | {
      type: 'display.set';
      state: DeviceDisplayState;
    }
  | {
      type: 'inbound.start';
      prompt: string;
      voice?: string;
    }
  | {
      /** El dueño habla directo por la bocina: modo de baja latencia. */
      type: 'intercom.start';
    }
  | {
      type: 'intercom.end';
    }
  | {
      /** Acceso concedido: el servo abre `holdMs` ms y vuelve a cerrar. */
      type: 'door.open';
      holdMs: number;
    }
  | {
      /** Cierra ya (asegurar la puerta); el firmware responde con `door.state`. */
      type: 'door.close';
    }
  | {
      /** Detector de luz: puede prender la luz (solo durante llamadas con Jarvis). */
      type: 'light.set';
      on: boolean;
    }
  | {
      type: 'error';
      message: string;
    };

export function parseDeviceMessage(raw: string): DeviceToServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
    return null;
  }
  const type = parsed.type;
  if (
    type === 'hello' ||
    type === 'session.request' ||
    type === 'session.end' ||
    type === 'door.state' ||
    type === 'telemetry'
  ) {
    return parsed as DeviceToServerMessage;
  }
  return null;
}
