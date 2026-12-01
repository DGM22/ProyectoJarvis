import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/sequelize';
import {
  createPool,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from 'mysql2/promise';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { parseMysqlUrl } from './dashboard-mapping';
import {
  DashboardWriter,
  type Row,
  type SourceDb,
  type TargetDb,
} from './dashboard-writer';

/** Cada cuánto se revisa la cola. */
export const POLL_MS = 2000;
/** Espera tras perder la conexión con MySQL. */
export const RETRY_MS = 30_000;
/** Filas por vuelta. */
const BATCH = 100;
/** Una fila que MySQL rechaza tantas veces se deja en la cola con su error. */
export const MAX_ATTEMPTS = 5;
/** Llave del candado de Postgres: solo un backend vacía la cola a la vez. */
const LOCK_KEY = 7_214_001;

interface OutboxRow {
  id: string;
  source_table: string;
  source_id: number;
}

/** Falla de red o del servidor (no de la fila): se reintenta todo más tarde. */
export function isConnectionError(error: unknown): boolean {
  const { code, fatal } = (error ?? {}) as { code?: string; fatal?: boolean };
  return (
    fatal === true ||
    /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH|PROTOCOL_)/.test(
      code ?? '',
    ) ||
    [
      'ER_CON_COUNT_ERROR',
      'ER_ACCESS_DENIED_ERROR',
      'ER_SERVER_SHUTDOWN',
      'ER_LOCK_WAIT_TIMEOUT',
      'ER_LOCK_DEADLOCK',
      'ER_OPTION_PREVENTS_STATEMENT',
    ].includes(code ?? '')
  );
}

/**
 * Manda el historial (sensores, visitas, accesos, actuadores, avisos, errores y
 * personas) a la base MySQL del tablero. Postgres sigue siendo la base de
 * operación; aquí solo se vacía `dashboard_outbox`, sin tocar las llamadas.
 * Se activa con DASHBOARD_MYSQL_URL.
 */
@Injectable()
export class DashboardSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DashboardSyncService.name);
  private pool: Pool | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private offline = false;

  constructor(
    private readonly config: ConfigService,
    @InjectConnection() private readonly sequelize: Sequelize,
  ) {}

  onModuleInit(): void {
    const url = this.config.get<string>('dashboard.url');
    if (!url) {
      this.logger.log('Sin DASHBOARD_MYSQL_URL: no se copia nada al tablero');
      return;
    }
    try {
      const options = parseMysqlUrl(
        url,
        this.config.get<string>('dashboard.ca'),
      );
      this.pool = createPool({
        ...options,
        // Las fechas se guardan en UTC; MySQL las convierte según quien consulte.
        timezone: 'Z',
        charset: 'utf8mb4',
        connectionLimit: 2,
        connectTimeout: 10_000,
      });
      this.pool.on('connection', (connection) => {
        void connection.query("SET time_zone = '+00:00'");
      });
      this.logger.log(`Historial → MySQL ${options.host}/${options.database}`);
      this.schedule(0);
    } catch (error) {
      this.logger.error(`Tablero desactivado: ${message(error)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
    await this.pool?.end();
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick().then((next) => this.schedule(next));
    }, delay);
  }

  /** @returns cuánto esperar antes de la siguiente vuelta. */
  private async tick(): Promise<number> {
    try {
      const copied = await this.drain();
      return copied === BATCH ? 0 : POLL_MS;
    } catch (error) {
      if (!this.offline) {
        this.offline = true;
        this.logger.warn(
          `Tablero sin conexión, se reintenta: ${message(error)}`,
        );
      }
      return RETRY_MS;
    }
  }

  /** Copia una tanda de la cola. Lanza si se cae alguna de las dos bases. */
  private async drain(): Promise<number> {
    return this.sequelize.transaction(async (transaction) => {
      // La transacción solo sostiene el candado; el avance se guarda fila por fila.
      const [lock] = await this.sequelize.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_xact_lock(:key) AS locked',
        {
          type: QueryTypes.SELECT,
          replacements: { key: LOCK_KEY },
          transaction,
        },
      );
      if (!lock.locked) return 0;

      const source: SourceDb = {
        select: async (sql, replacements) => {
          const [rows] = await this.sequelize.query(sql, {
            replacements,
            transaction: null,
          });
          return rows as Row[];
        },
      };
      const pending = (await source.select(
        `SELECT id, source_table, source_id FROM dashboard_outbox
          WHERE attempts < :max ORDER BY id LIMIT :limit`,
        { max: MAX_ATTEMPTS, limit: BATCH },
      )) as unknown as OutboxRow[];
      if (pending.length === 0) return 0;

      const writer = new DashboardWriter(source, this.targetDb());
      for (const item of pending) {
        try {
          await writer.copy(item.source_table, item.source_id);
          await source.select('DELETE FROM dashboard_outbox WHERE id = :id', {
            id: item.id,
          });
          if (this.offline) {
            this.offline = false;
            this.logger.log('Tablero otra vez en línea');
          }
        } catch (error) {
          if (isConnectionError(error)) throw error;
          this.logger.error(
            `No se pudo copiar ${item.source_table}#${item.source_id}: ${message(error)}`,
          );
          await source.select(
            `UPDATE dashboard_outbox SET attempts = attempts + 1, last_error = :error
              WHERE id = :id`,
            { id: item.id, error: message(error).slice(0, 500) },
          );
        }
      }
      return pending.length;
    });
  }

  private targetDb(): TargetDb {
    const pool = this.pool!;
    return {
      select: async (sql, params) => {
        const [rows] = await pool.query<RowDataPacket[]>(sql, params);
        return rows;
      },
      execute: async (sql, params) => {
        const [result] = await pool.query<ResultSetHeader>(sql, params);
        return result;
      },
    };
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
