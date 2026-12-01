'use strict';

/**
 * Alertas de seguridad (amenazas en la puerta): qué dijo el visitante, foto de
 * la cámara y si alguien de la casa ya la vio.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('security_alerts', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      occurred_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
      },
      kind: { type: Sequelize.STRING(32), allowNull: false },
      quote: { type: Sequelize.TEXT, allowNull: false },
      description: { type: Sequelize.TEXT, allowNull: true },
      source: { type: Sequelize.STRING(16), allowNull: false },
      session_key: { type: Sequelize.STRING(64), allowNull: true },
      photo: { type: Sequelize.BLOB, allowNull: true },
      acknowledged_at: { type: Sequelize.DATE, allowNull: true },
      acknowledged_by_person_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'people', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
    });
    await queryInterface.addIndex('security_alerts', ['occurred_at']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('security_alerts');
  },
};
