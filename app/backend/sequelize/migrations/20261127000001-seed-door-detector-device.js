'use strict';

/**
 * Registra el "Detector de puerta" (ESP8266 de firmware-detector-puerta/):
 * un dispositivo con su token, el sensor magnético `door_contact` y el servo
 * de la chapa emparejado con ese sensor.
 *
 * Solo se guarda el hash SHA-256 del token (igual que DevicesService). El token
 * en claro vive en firmware-detector-puerta/src/secrets.h (gitignored). Para
 * cambiarlo: rota el token desde la app y pega el nuevo en secrets.h.
 */
const TOKEN_HASH =
  '398e28c82d8ac6ea4c50dec90484edf1c82b89ad973e6f86d49de94a00aa22b6';
const TOKEN_PREFIX = 'jdv_KqJw';
const DEVICE_NAME = 'Detector de puerta';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [existing] = await sequelize.query(
        'SELECT id FROM devices WHERE token_hash = :hash',
        { replacements: { hash: TOKEN_HASH }, transaction },
      );
      if (existing.length > 0) {
        return;
      }

      const [[device]] = await sequelize.query(
        `INSERT INTO devices (name, token_hash, token_prefix, status, active, created_at, updated_at)
         VALUES (:name, :hash, :prefix, 'offline', true, NOW(), NOW())
         RETURNING id`,
        {
          replacements: { name: DEVICE_NAME, hash: TOKEN_HASH, prefix: TOKEN_PREFIX },
          transaction,
        },
      );

      const [[sensor]] = await sequelize.query(
        `INSERT INTO sensors (device_id, name, description)
         VALUES (:deviceId, 'door_contact', 'Sensor magnético del detector de puerta')
         RETURNING id`,
        { replacements: { deviceId: device.id }, transaction },
      );

      await sequelize.query(
        `INSERT INTO actuators (device_id, paired_sensor_id, type)
         VALUES (:deviceId, :sensorId, 'servo')`,
        { replacements: { deviceId: device.id, sensorId: sensor.id }, transaction },
      );
    });
  },

  async down(queryInterface) {
    // Sensores y actuadores caen por ON DELETE CASCADE. Si ya tiene visitas la
    // BD lo impide (RESTRICT): en ese caso se queda.
    await queryInterface.sequelize.query(
      'DELETE FROM devices WHERE token_hash = :hash',
      { replacements: { hash: TOKEN_HASH } },
    );
  },
};
