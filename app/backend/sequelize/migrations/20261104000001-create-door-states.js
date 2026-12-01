'use strict';

/**
 * Estado de la puerta que manda el sensor magnético (tabla `puerta` del diseño
 * en MySQL, traducida a la convención del proyecto):
 *
 *   puerta → door_states
 *     id_puerta  → id
 *     id_sensor  → sensor_id   (el sensor `door_contact` del dispositivo)
 *     abierta    → is_open     (true = abierta, false = cerrada)
 *     fecha_hora → recorded_at
 *
 * Una fila por cada cambio. El estado actual es la fila más reciente:
 *   SELECT is_open, recorded_at FROM door_states
 *   WHERE sensor_id = :id ORDER BY recorded_at DESC, id DESC LIMIT 1;
 *
 * ON DELETE RESTRICT igual que `sensor_readings`: si la puerta ya tiene
 * historial, borrar el dispositivo lo archiva en lugar de perder los datos.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'door_states',
        {
          id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
          sensor_id: {
            type: Sequelize.INTEGER,
            allowNull: false,
            references: { model: 'sensors', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'RESTRICT',
          },
          is_open: { type: Sequelize.BOOLEAN, allowNull: false },
          recorded_at: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('NOW()'),
          },
        },
        { transaction },
      );
      await queryInterface.addIndex('door_states', ['sensor_id', 'recorded_at'], {
        name: 'ix_door_states_sensor_recorded',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('door_states');
  },
};
