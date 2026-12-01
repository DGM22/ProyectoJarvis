import { join } from 'path';

/**
 * Configuración tipada de la aplicación a partir de variables de entorno.
 *
 * Cada clave define un valor por defecto apto para desarrollo local, de modo que
 * el backend arranque sin un `.env` completo.
 */
export default () => ({
  backendPort: parseInt(process.env.BACKEND_PORT ?? '3000', 10),
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
  auth: {
    /** Firma las cookies de sesión. Sin él, las sesiones mueren al reiniciar. */
    secret: process.env.AUTH_SECRET ?? '',
    sessionDays: parseInt(process.env.AUTH_SESSION_DAYS ?? '30', 10),
  },
  app: {
    timezone: process.env.APP_TIMEZONE ?? 'America/Mexico_City',
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? '',
    realtimeModel: process.env.OPENAI_REALTIME_MODEL ?? 'gpt-realtime-2.1',
    realtimeVoice: process.env.OPENAI_REALTIME_VOICE ?? 'cedar',
    // Modelo con visión para "¿hay alguien en el timbre?" (foto de la cámara).
    visionModel: process.env.OPENAI_VISION_MODEL ?? 'gpt-4.1-mini',
  },
  database: {
    host: process.env.POSTGRES_HOST ?? 'localhost',
    port: parseInt(process.env.POSTGRES_PORT ?? '5432', 10),
    username: process.env.POSTGRES_USER ?? 'jarvis',
    password: process.env.POSTGRES_PASSWORD ?? 'jarvis_secret',
    name: process.env.POSTGRES_DB ?? 'jarvis',
  },
  wakeword: {
    serviceUrl: process.env.WAKEWORD_SERVICE_URL ?? 'ws://localhost:8765',
    wsToken: process.env.WAKEWORD_WS_TOKEN ?? '',
  },
  aws: {
    // Sin región la verificación facial queda deshabilitada. Las credenciales
    // las resuelve el SDK (AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY o rol IAM).
    region: process.env.AWS_REGION ?? '',
    faceMatchThreshold: parseFloat(process.env.FACE_MATCH_THRESHOLD ?? '90'),
  },
  face: {
    // `local` = contenedor faceid (OpenCV YuNet + SFace); `rekognition` = AWS.
    provider: process.env.FACE_PROVIDER === 'rekognition' ? 'rekognition' : 'local',
    serviceUrl: process.env.FACEID_SERVICE_URL ?? 'http://localhost:8766',
    token: process.env.FACEID_TOKEN ?? '',
    // Coseno SFace × 100. Calibrado 2026-11-04: 5,749 desconocidos de LFW dieron
    // máx. 36.9; el dueño con fotos tipo cámara (320×240, oscuro) dio ≥ 65.8.
    localThreshold: parseFloat(process.env.FACE_LOCAL_THRESHOLD ?? '50'),
    // Prueba de vida: sin ella nadie entra solo por su cara (solo con faceid).
    requireLiveness: process.env.FACE_REQUIRE_LIVENESS !== 'false',
    // Giro mínimo de la cabeza durante la ráfaga (foto inclinada ±45° = 0.18).
    minYawRange: parseFloat(process.env.FACE_MIN_YAW_RANGE ?? '0.22'),
    // Similitud mínima para que un frame girado siga contando como la misma persona.
    samePersonFloor: parseFloat(process.env.FACE_SAME_PERSON_FLOOR ?? '35'),
  },
  door: {
    // Cuánto tiempo se queda abierto el servo al conceder acceso (rostro o app).
    openMs: parseInt(process.env.DOOR_OPEN_MS ?? '5000', 10),
  },
  demoApi: {
    // API Flask de la demo (MySQL local). Vacío = no se manda nada.
    url: process.env.DEMO_API_URL ?? '',
    // IDs del seed MySQL: actuador 2=bocina.
    ids: {
      speaker: parseInt(process.env.DEMO_API_ACTUATOR_SPEAKER ?? '2', 10),
    },
  },
  dashboard: {
    // MySQL que lee el tablero. Vacío = no se copia nada (Postgres sigue igual).
    url: process.env.DASHBOARD_MYSQL_URL ?? '',
    // Opcional: certificado CA (PEM) para validar el servidor.
    ca: process.env.DASHBOARD_MYSQL_CA ?? '',
  },
  monorepoRoot: join(__dirname, '../../../..'),
});
