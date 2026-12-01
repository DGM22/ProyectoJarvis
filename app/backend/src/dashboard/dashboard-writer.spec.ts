/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/restrict-template-expressions */
import { clip, deviceFor, parseMysqlUrl } from './dashboard-mapping';
import { isConnectionError } from './dashboard-sync.service';
import { DashboardWriter, type Row } from './dashboard-writer';

/** Postgres y MySQL de mentira: solo las consultas que hace el escritor. */
function setup(tables: Record<string, Row[]>) {
  const map = new Map<string, number>();
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  let nextId = 100;
  const source = {
    select: jest.fn(async (sql: string, p: Record<string, unknown>) => {
      if (sql.includes('INSERT INTO dashboard_map')) {
        map.set(`${p.table}:${p.id}:${p.targetTable}`, p.insertId as number);
        return [];
      }
      if (sql.includes('FROM dashboard_map')) {
        const found = map.get(`${p.table}:${p.id}:${p.targetTable}`);
        return found === undefined ? [] : [{ target_id: found }];
      }
      if (sql.includes('id < :id')) {
        return tables.sensor_readings
          .filter(
            (r) => r.sensor_id === p.sensorId && Number(r.id) < Number(p.id),
          )
          .reverse();
      }
      const table = /FROM (\w+)/.exec(sql)![1];
      const key = sql.includes('device_id = :id') ? 'device_id' : 'id';
      return (tables[table] ?? []).filter((r) => r[key] === p.id);
    }),
  };
  const target = {
    select: jest.fn(async (sql: string) => {
      if (sql.includes('FROM sensor ')) return [{ id_sensor: 4 }];
      if (sql.includes('FROM actuador')) return [{ id_actuador: 2 }];
      return [{ id_dispositivo: 1 }];
    }),
    execute: jest.fn(async (sql: string, params: unknown[]) => {
      writes.push({ sql: sql.replace(/\s+/g, ' '), params });
      return { insertId: nextId++, affectedRows: 1 };
    }),
  };
  return { writer: new DashboardWriter(source, target), writes, map, target };
}

const person = { id: 1, name: 'Ana', role: 'owner', active: true };
const interaction = {
  id: 7,
  sensor_id: 3,
  occurred_at: new Date('2026-11-30T10:00:00Z'),
  reason: 'Tocaron el timbre',
  handled_by_ai: true,
  transcript: null,
};

describe('DashboardWriter', () => {
  it('copia primero lo que la fila necesita y traduce los valores', async () => {
    const { writer, writes } = setup({
      people: [person],
      sensors: [{ id: 3, name: 'doorbell_button' }],
      interactions: [interaction],
      notifications: [
        {
          id: 9,
          interaction_id: 7,
          person_id: 1,
          sent_at: new Date(),
          response: 'open',
          responded_at: new Date(),
        },
      ],
    });

    await writer.copy('notifications', 9);

    expect(writes.map((w) => w.sql.split(' (')[0])).toEqual([
      'INSERT INTO interaccion',
      'INSERT INTO persona',
      'INSERT INTO notificacion',
    ]);
    expect(writes[1].params).toEqual(['Ana', 'dueno', true]);
    expect(writes[2].params).toEqual(
      expect.arrayContaining([100, 101, 'abrir']),
    );
  });

  it('la segunda vez actualiza la misma fila', async () => {
    const { writer, writes } = setup({ people: [person] });

    await writer.copy('people', 1);
    await writer.copy('people', 1);

    expect(writes[1].sql).toContain('UPDATE persona SET');
    expect(writes[1].params.at(-1)).toBe(100);
  });

  it('vuelve a insertar si la fila ya no está en MySQL', async () => {
    const { writer, target, map } = setup({ people: [person] });
    map.set('people:1:persona', 55);
    target.execute.mockResolvedValueOnce({ insertId: 0, affectedRows: 0 });

    await expect(writer.copy('people', 1)).resolves.toBe(100);
    expect(map.get('people:1:persona')).toBe(100);
  });

  it('una persona borrada queda inactiva', async () => {
    const { writer, writes, map } = setup({ people: [] });
    map.set('people:1:persona', 55);

    await writer.copy('people', 1);

    expect(writes).toEqual([
      {
        sql: 'UPDATE persona SET activo = 0 WHERE id_persona = ?',
        params: [55],
      },
    ]);
  });

  it('la tabla puerta solo recibe los cambios del sensor magnético', async () => {
    const reading = (id: number, value: number) => ({
      id,
      sensor_id: 17,
      value,
      unit: null,
      recorded_at: new Date(),
    });
    const { writer, writes } = setup({
      sensors: [{ id: 17, name: 'door_contact' }],
      sensor_readings: [reading(1, 1), reading(2, 1), reading(3, 0)],
    });

    for (const id of [1, 2, 3]) await writer.copy('sensor_readings', id);

    const door = writes.filter((w) => w.sql.startsWith('INSERT INTO puerta'));
    expect(door.map((w) => w.params[1])).toEqual([true, false]);
    expect(
      writes.filter((w) => w.sql.startsWith('INSERT INTO lectura_sensor')),
    ).toHaveLength(3);
  });
});

describe('utilidades del tablero', () => {
  it('lee la URL de MySQL con TLS', () => {
    expect(
      parseMysqlUrl('mysql://u:p%40ss@db.test:1234/jarvis?ssl-mode=REQUIRED'),
    ).toEqual({
      host: 'db.test',
      port: 1234,
      user: 'u',
      password: 'p@ss',
      database: 'jarvis',
      ssl: { rejectUnauthorized: false },
    });
    expect(() => parseMysqlUrl('mysql://u:p@db.test:1234')).toThrow();
  });

  it('ubica cada dispositivo en su módulo', () => {
    expect(deviceFor(['light_level'])).toBe('esp32_luz');
    expect(deviceFor(['door_contact'])).toBe('esp32_puerta');
    expect(deviceFor(['microphone', 'door_contact'])).toBe('esp32_voz');
  });

  it('recorta sin partir caracteres', () => {
    expect(clip('ab😀cd', 3)).toBe('ab😀');
    expect(clip(null, 3)).toBeNull();
  });

  it('distingue caídas de conexión de filas rechazadas', () => {
    expect(isConnectionError({ code: 'ECONNRESET' })).toBe(true);
    expect(isConnectionError({ code: 'ER_ACCESS_DENIED_ERROR' })).toBe(true);
    expect(isConnectionError({ code: 'ER_CHECK_CONSTRAINT_VIOLATED' })).toBe(
      false,
    );
  });
});
