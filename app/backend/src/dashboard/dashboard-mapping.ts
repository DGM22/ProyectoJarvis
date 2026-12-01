/**
 * Cómo se traduce el inventario y los valores de Postgres (inglés) a la base
 * MySQL del tablero (español, ver docs/database/jarvis_mysql_setup.sql).
 */

export interface TargetSensor {
  device: string;
  name: string;
  description: string;
}

export interface TargetActuator {
  device: string;
  type: string;
  /** Sensor con el que hace pareja si hay que crearlo. */
  pairedSensor: string | null;
}

/** `sensors.name` → sensor del tablero. Si no existe en MySQL, se crea. */
export const SENSORS: Record<string, TargetSensor> = {
  light_level: {
    device: 'esp32_luz',
    name: 'luz',
    description: 'Fotoresistencia LDR',
  },
  microphone: {
    device: 'esp32_voz',
    name: 'microfono',
    description: 'Microfono para platica con el chat',
  },
  doorbell_button: {
    device: 'esp32_voz',
    name: 'boton_timbre',
    description: 'Boton del timbre',
  },
  camera: {
    device: 'esp32_camara',
    name: 'camara',
    description: 'Camara para deteccion facial',
  },
  door_contact: {
    device: 'esp32_puerta',
    name: 'reed_puerta',
    description: 'Sensor magnetico de puerta',
  },
};

/** `actuators.type` → actuador del tablero. */
export const ACTUATORS: Record<string, TargetActuator> = {
  speaker: { device: 'esp32_voz', type: 'bocina', pairedSensor: 'microfono' },
  light: { device: 'esp32_luz', type: 'foco', pairedSensor: 'luz' },
  servo: { device: 'esp32_camara', type: 'servo', pairedSensor: 'camara' },
  entry_led: { device: 'esp32_voz', type: 'led_entrada', pairedSensor: null },
  buzzer: { device: 'esp32_voz', type: 'buzzer', pairedSensor: null },
};

export const ROLES: Record<string, string> = {
  owner: 'dueno',
  resident: 'residente',
  guest: 'invitado',
};

export const RESPONSES: Record<string, string> = {
  open: 'abrir',
  ignore: 'ignorar',
  expired: 'expirado',
};

/** Módulo del tablero al que pertenece un dispositivo, según sus sensores. */
export function deviceFor(sensorNames: string[]): string {
  if (sensorNames.includes('light_level')) return SENSORS.light_level.device;
  if (sensorNames.length === 1 && sensorNames[0] === 'door_contact') {
    return SENSORS.door_contact.device;
  }
  return SENSORS.microphone.device;
}

/** Recorta al ancho de la columna (MySQL en modo estricto rechaza lo que sobra). */
export function clip(
  value: string | null | undefined,
  max: number,
): string | null {
  if (value === null || value === undefined) return null;
  return Array.from(value).slice(0, max).join('');
}

/** Un TEXT de MySQL admite 65 535 bytes; en utf8mb4 cada carácter usa hasta 4. */
export const TEXT_MAX = 16000;

export interface MysqlOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: { rejectUnauthorized: boolean; ca?: string };
}

/**
 * Lee una URL `mysql://usuario:clave@host:puerto/base?ssl-mode=REQUIRED`.
 * `REQUIRED` cifra sin validar el certificado (igual que el cliente `mysql`);
 * con `ca` además se valida contra ese certificado.
 */
export function parseMysqlUrl(url: string, ca?: string): MysqlOptions {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (parsed.protocol !== 'mysql:' || !parsed.hostname || !database) {
    throw new Error(
      'DASHBOARD_MYSQL_URL debe ser mysql://usuario:clave@host:puerto/base',
    );
  }
  const sslMode = (parsed.searchParams.get('ssl-mode') ?? '').toUpperCase();
  const ssl = ca
    ? { rejectUnauthorized: true, ca }
    : sslMode && sslMode !== 'DISABLED'
      ? { rejectUnauthorized: false }
      : undefined;
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
    ...(ssl ? { ssl } : {}),
  };
}
