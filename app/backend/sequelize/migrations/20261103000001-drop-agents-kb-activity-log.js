'use strict';

/**
 * Jarvis pasa a ser solo agente de seguridad: se quitan los agentes editables,
 * la knowledge base y el log de tools. Lo que pasa en la puerta ya vive en
 * `interactions` y sus tablas hijas (reconocimientos, accesos, avisos).
 *
 * Se conservan: people (fotos de rostro), users, devices, sensors, actuators,
 * interactions, recognitions, accesses, notifications, app_settings, etc.
 */
const TABLES = [
  'kb_duplicate_candidates',
  'kb_facts_history',
  'kb_facts',
  'entities',
  'agents',
  'activity_log_entries',
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of TABLES) {
        await queryInterface.sequelize.query(`DROP TABLE IF EXISTS ${table} CASCADE;`, {
          transaction,
        });
      }
    });
  },

  async down() {
    // Los datos ya no existen y el código que usaba estas tablas se borró.
    throw new Error(
      'Irreversible: agents, knowledge base and activity log were removed. Restore from a backup if needed.',
    );
  },
};
