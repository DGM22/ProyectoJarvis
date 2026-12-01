import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** IDs del seed de la base MySQL de la API Flask (docs/database/jarvis_mysql_setup.sql). */
interface DemoApiIds {
  speaker: number;
}

/**
 * Guarda en la API Flask de la demo (MySQL local) lo que dice la IA.
 * Solo se activa con DEMO_API_URL. Nunca bloquea ni rompe la llamada: si la
 * API no está arriba, se anota un aviso en el log y Jarvis sigue igual.
 */
@Injectable()
export class DemoApiService {
  private readonly logger = new Logger(DemoApiService.name);
  private readonly baseUrl: string;
  private readonly ids: DemoApiIds;
  private readonly timeoutMs = 5000;
  /** id de la interacción en Postgres → id_interaccion en MySQL. */
  private readonly remoteIds = new Map<number, Promise<number | null>>();

  constructor(config: ConfigService) {
    this.baseUrl = (config.get<string>('demoApi.url') ?? '').replace(/\/+$/, '');
    this.ids = config.get<DemoApiIds>('demoApi.ids') ?? { speaker: 2 };
    if (this.enabled) {
      this.logger.log(`Eventos de las visitas → ${this.baseUrl}`);
    }
  }

  get enabled(): boolean {
    return this.baseUrl.length > 0;
  }

  /**
   * Empezó una visita: el ESP32 ya creó la `interaccion` en Flask al picar el
   * botón y mandó su `id_interaccion`. Sin id no se guardan respuestas.
   */
  linkInteraction(localId: number, remoteId: number | undefined): void {
    if (!this.enabled || remoteId === undefined) return;
    this.remoteIds.set(localId, Promise.resolve(remoteId));
  }

  /** Lo que Jarvis dijo por la bocina. */
  aiResponse(localId: number, text: string): void {
    void this.withRemoteId(localId, (id) =>
      this.post('/actuadores/respuestas', {
        id_interaccion: id,
        id_actuador: this.ids.speaker,
        texto_respuesta: text,
      }),
    );
  }

  private async withRemoteId(
    localId: number,
    task: (remoteId: number) => Promise<unknown>,
  ): Promise<void> {
    if (!this.enabled) return;
    const remoteId = await this.remoteIds.get(localId);
    if (remoteId == null) return;
    await task(remoteId);
  }

  /** Terminó la visita: ya no se mandan más respuestas con ese id. */
  interactionEnded(localId: number): void {
    this.remoteIds.delete(localId);
  }

  private async post<T>(path: string, body: unknown): Promise<T | null> {
    const method = 'POST';
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        this.logger.warn(`${method} ${path} → ${response.status} ${await response.text()}`);
        return null;
      }
      return (await response.json()) as T;
    } catch (error) {
      this.logger.warn(
        `${method} ${path} falló: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
