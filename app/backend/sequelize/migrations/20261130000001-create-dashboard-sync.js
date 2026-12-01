'use strict';

/**
 * Cola para copiar el historial a la base MySQL del tablero
 * (src/dashboard/dashboard-sync.service.ts).
 *
 * Un trigger anota en `dashboard_outbox` cada fila nueva o cambiada, así no se
 * escapa ninguna escritura y, si MySQL no responde, nada se pierde: la cola se
 * vacía cuando vuelve. `dashboard_map` recuerda qué id le tocó en MySQL a cada
 * fila de Postgres.
 *
 * Al crear la cola se encola todo el historial que ya existía.
 */

/** En orden de dependencias: primero las tablas a las que apuntan las demás. */
const TABLES = [
  'people',
  'interactions',
  'sensor_readings',
  'recognitions',
  'ai_responses',
  'accesses',
  'actuator_activations',
  'notifications',
  'pipeline_errors',
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const q = (sql) => sequelize.query(sql, { transaction });

      await q(`
        CREATE TABLE dashboard_outbox (
          id BIGSERIAL PRIMARY KEY,
          source_table VARCHAR(40) NOT NULL,
          source_id INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await q(`
        CREATE TABLE dashboard_map (
          source_table VARCHAR(40) NOT NULL,
          source_id INTEGER NOT NULL,
          target_table VARCHAR(40) NOT NULL,
          target_id INTEGER NOT NULL,
          PRIMARY KEY (source_table, source_id, target_table)
        )
      `);
      await q(`
        CREATE FUNCTION dashboard_enqueue() RETURNS trigger AS $$
        BEGIN
          INSERT INTO dashboard_outbox (source_table, source_id)
          VALUES (TG_TABLE_NAME, CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END);
          RETURN NULL;
        END;
        $$ LANGUAGE plpgsql
      `);

      for (const table of TABLES) {
        // De las personas también interesa la baja (se marca inactiva en MySQL).
        const events = table === 'people' ? 'INSERT OR UPDATE OR DELETE' : 'INSERT OR UPDATE';
        await q(`
          CREATE TRIGGER trg_dashboard_${table}
          AFTER ${events} ON ${table}
          FOR EACH ROW EXECUTE FUNCTION dashboard_enqueue()
        `);
        await q(`
          INSERT INTO dashboard_outbox (source_table, source_id)
          SELECT '${table}', id FROM ${table} ORDER BY id
        `);
      }
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const q = (sql) => sequelize.query(sql, { transaction });
      for (const table of TABLES) {
        await q(`DROP TRIGGER IF EXISTS trg_dashboard_${table} ON ${table}`);
      }
      await q('DROP FUNCTION IF EXISTS dashboard_enqueue()');
      await q('DROP TABLE IF EXISTS dashboard_map');
      await q('DROP TABLE IF EXISTS dashboard_outbox');
    });
  },
};
