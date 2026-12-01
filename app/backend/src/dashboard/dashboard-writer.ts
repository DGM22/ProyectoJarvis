import {
  ACTUATORS,
  RESPONSES,
  ROLES,
  SENSORS,
  TEXT_MAX,
  clip,
  deviceFor,
} from './dashboard-mapping';

export type Row = Record<string, unknown>;

/** Lo que se necesita de las dos bases (facilita probarlo sin ellas). */
export interface SourceDb {
  select(sql: string, params: Record<string, unknown>): Promise<Row[]>;
}

export interface TargetDb {
  select(sql: string, params: unknown[]): Promise<Row[]>;
  /** `affectedRows` cuenta las filas encontradas, aunque no cambien. */
  execute(
    sql: string,
    params: unknown[],
  ): Promise<{ insertId: number; affectedRows: number }>;
}

/** Nombre de la llave primaria de cada tabla del tablero. */
const KEYS: Record<string, string> = {
  persona: 'id_persona',
  interaccion: 'id_interaccion',
  lectura_sensor: 'id_lectura',
  puerta: 'id_puerta',
  reconocimiento: 'id_reconocimiento',
  respuesta_ia: 'id_respuesta',
  acceso: 'id_acceso',
  activacion_actuador: 'id_activacion',
  notificacion: 'id_notificacion',
  error_pipeline: 'id_error',
};

/** Tabla de Postgres → tabla principal del tablero. */
export const TARGETS: Record<string, string> = {
  people: 'persona',
  interactions: 'interaccion',
  sensor_readings: 'lectura_sensor',
  recognitions: 'reconocimiento',
  ai_responses: 'respuesta_ia',
  accesses: 'acceso',
  actuator_activations: 'activacion_actuador',
  notifications: 'notificacion',
  pipeline_errors: 'error_pipeline',
};

/**
 * Copia una fila de Postgres a MySQL. Es idempotente: la primera vez inserta y
 * recuerda el id en `dashboard_map`; después actualiza esa misma fila. Si la
 * fila depende de otra que aún no está en MySQL, la copia antes.
 */
export class DashboardWriter {
  constructor(
    private readonly source: SourceDb,
    private readonly target: TargetDb,
  ) {}

  /** @returns el id en MySQL, o `null` si la fila ya no existe en Postgres. */
  async copy(table: string, id: number): Promise<number | null> {
    const targetTable = TARGETS[table];
    if (!targetTable) {
      throw new Error(`Tabla sin destino en el tablero: ${table}`);
    }
    const [row] = await this.source.select(
      `SELECT * FROM ${table} WHERE id = :id`,
      { id },
    );
    if (!row) {
      // Persona dada de baja: se conserva su historial, solo queda inactiva.
      const known =
        table === 'people' ? await this.mapped(table, id, targetTable) : null;
      if (known !== null) {
        await this.target.execute(
          'UPDATE persona SET activo = 0 WHERE id_persona = ?',
          [known],
        );
      }
      return known;
    }
    const targetId = await this.upsert(
      table,
      id,
      targetTable,
      await this.values(table, row),
    );
    if (table === 'sensor_readings') {
      await this.copyDoorState(row);
    }
    return targetId;
  }

  private async values(table: string, row: Row): Promise<Row> {
    switch (table) {
      case 'people':
        return {
          nombre: clip(row.name as string | null, 80),
          rol: ROLES[String(row.role)] ?? 'residente',
          activo: row.active,
        };
      case 'interactions':
        return {
          id_sensor: await this.sensorId(Number(row.sensor_id)),
          fecha_hora: row.occurred_at,
          motivo: clip(row.reason as string | null, 100),
          gestionada_por_ia: row.handled_by_ai,
          transcripcion: clip(row.transcript as string | null, TEXT_MAX),
        };
      case 'sensor_readings':
        return {
          id_sensor: await this.sensorId(Number(row.sensor_id)),
          fecha_hora: row.recorded_at,
          valor: row.value,
          unidad: clip(row.unit as string | null, 10),
        };
      case 'recognitions':
        return {
          id_interaccion: await this.parent('interactions', row.interaction_id),
          id_persona: await this.parent('people', row.person_id),
          reconocido: row.recognized,
          confianza: row.confidence,
        };
      case 'ai_responses':
        return {
          id_interaccion: await this.parent('interactions', row.interaction_id),
          id_actuador: await this.actuatorId(Number(row.actuator_id)),
          texto_respuesta: clip(row.response_text as string | null, TEXT_MAX),
          fecha_hora: row.created_at,
        };
      case 'accesses':
        return {
          id_interaccion: await this.parent('interactions', row.interaction_id),
          id_persona: await this.parent('people', row.person_id),
          segundos_abierta: row.seconds_open,
          acceso_concedido: row.access_granted,
          completo: row.completed,
          cierre_exitoso: row.closed_ok,
          hubo_error: row.had_error,
        };
      case 'actuator_activations':
        // `duracion_s` la calcula MySQL.
        return {
          id_actuador: await this.actuatorId(Number(row.actuator_id)),
          id_interaccion: await this.parent('interactions', row.interaction_id),
          inicio: row.started_at,
          fin: row.ended_at,
        };
      case 'notifications':
        return {
          id_interaccion: await this.parent('interactions', row.interaction_id),
          id_persona: await this.parent('people', row.person_id),
          enviada_en: row.sent_at,
          respuesta:
            row.response === null ? null : RESPONSES[row.response as string],
          respondida_en: row.responded_at,
        };
      case 'pipeline_errors':
        return {
          id_dispositivo: await this.deviceId(Number(row.device_id)),
          id_interaccion: await this.parent('interactions', row.interaction_id),
          fecha_hora: row.occurred_at,
          codigo: clip(row.code as string | null, 20),
          descripcion: clip(row.description as string | null, TEXT_MAX),
        };
      default:
        throw new Error(`Tabla sin destino en el tablero: ${table}`);
    }
  }

  /** La tabla `puerta` del tablero solo guarda los cambios del sensor magnético. */
  private async copyDoorState(row: Row): Promise<void> {
    const [sensor] = await this.source.select(
      'SELECT name FROM sensors WHERE id = :id',
      {
        id: row.sensor_id,
      },
    );
    if (sensor?.name !== 'door_contact') return;
    const [previous] = await this.source.select(
      `SELECT value FROM sensor_readings
        WHERE sensor_id = :sensorId AND id < :id ORDER BY id DESC LIMIT 1`,
      { sensorId: row.sensor_id, id: row.id },
    );
    const isOpen = Number(row.value) !== 0;
    if (previous && (Number(previous.value) !== 0) === isOpen) return;
    await this.upsert('sensor_readings', Number(row.id), 'puerta', {
      id_sensor: await this.sensorId(Number(row.sensor_id)),
      abierta: isOpen,
      fecha_hora: row.recorded_at,
    });
  }

  private async parent(table: string, id: unknown): Promise<number | null> {
    if (id === null || id === undefined) return null;
    return (
      (await this.mapped(table, Number(id), TARGETS[table])) ??
      (await this.copy(table, Number(id)))
    );
  }

  private async mapped(
    table: string,
    id: number,
    targetTable: string,
  ): Promise<number | null> {
    const [found] = await this.source.select(
      `SELECT target_id FROM dashboard_map
        WHERE source_table = :table AND source_id = :id AND target_table = :targetTable`,
      { table, id, targetTable },
    );
    return found ? Number(found.target_id) : null;
  }

  private async upsert(
    table: string,
    id: number,
    targetTable: string,
    values: Row,
  ): Promise<number> {
    const columns = Object.keys(values);
    const params = columns.map((column) => values[column] ?? null);
    const known = await this.mapped(table, id, targetTable);
    if (known !== null) {
      const { affectedRows } = await this.target.execute(
        `UPDATE ${targetTable} SET ${columns.map((c) => `${c} = ?`).join(', ')}
          WHERE ${KEYS[targetTable]} = ?`,
        [...params, known],
      );
      if (affectedRows > 0) return known;
      // Alguien borró la fila en MySQL (o se recreó la base): se vuelve a insertar.
    }
    const { insertId } = await this.target.execute(
      `INSERT INTO ${targetTable} (${columns.join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
      params,
    );
    await this.source.select(
      `INSERT INTO dashboard_map (source_table, source_id, target_table, target_id)
       VALUES (:table, :id, :targetTable, :insertId)
       ON CONFLICT (source_table, source_id, target_table)
       DO UPDATE SET target_id = EXCLUDED.target_id`,
      { table, id, targetTable, insertId },
    );
    return insertId;
  }

  private async sensorId(sourceId: number): Promise<number> {
    const [sensor] = await this.source.select(
      'SELECT name FROM sensors WHERE id = :id',
      {
        id: sourceId,
      },
    );
    const wanted = SENSORS[String(sensor?.name)];
    if (!wanted) {
      throw new Error(
        `Sensor sin equivalente en el tablero: ${String(sensor?.name)}`,
      );
    }
    return this.ensureSensor(wanted.name);
  }

  private async ensureSensor(name: string): Promise<number> {
    const wanted = Object.values(SENSORS).find(
      (sensor) => sensor.name === name,
    )!;
    const find = () =>
      this.target.select(
        'SELECT id_sensor FROM sensor WHERE nombre = ? ORDER BY id_sensor LIMIT 1',
        [name],
      );
    const [existing] = await find();
    if (existing) return Number(existing.id_sensor);
    const { insertId } = await this.target.execute(
      'INSERT INTO sensor (id_dispositivo, nombre, descripcion) VALUES (?, ?, ?)',
      [await this.ensureDevice(wanted.device), wanted.name, wanted.description],
    );
    return insertId;
  }

  private async actuatorId(sourceId: number): Promise<number> {
    const [actuator] = await this.source.select(
      'SELECT type FROM actuators WHERE id = :id',
      {
        id: sourceId,
      },
    );
    const wanted = ACTUATORS[String(actuator?.type)];
    if (!wanted) {
      throw new Error(
        `Actuador sin equivalente en el tablero: ${String(actuator?.type)}`,
      );
    }
    const [existing] = await this.target.select(
      'SELECT id_actuador FROM actuador WHERE tipo = ? ORDER BY id_actuador LIMIT 1',
      [wanted.type],
    );
    if (existing) return Number(existing.id_actuador);
    const device = await this.ensureDevice(wanted.device);
    const paired = wanted.pairedSensor
      ? await this.ensureSensor(wanted.pairedSensor)
      : null;
    const { insertId } = await this.target.execute(
      'INSERT INTO actuador (id_dispositivo, id_sensor_par, tipo) VALUES (?, ?, ?)',
      [device, paired, wanted.type],
    );
    return insertId;
  }

  private async deviceId(sourceId: number): Promise<number> {
    const sensors = await this.source.select(
      'SELECT name FROM sensors WHERE device_id = :id',
      {
        id: sourceId,
      },
    );
    return this.ensureDevice(
      deviceFor(sensors.map((sensor) => String(sensor.name))),
    );
  }

  private async ensureDevice(name: string): Promise<number> {
    const [existing] = await this.target.select(
      'SELECT id_dispositivo FROM dispositivo WHERE nombre = ?',
      [name],
    );
    if (existing) return Number(existing.id_dispositivo);
    const { insertId } = await this.target.execute(
      'INSERT INTO dispositivo (nombre) VALUES (?)',
      [name],
    );
    return insertId;
  }
}
