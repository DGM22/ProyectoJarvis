'use strict';

/**
 * Registra el "Detector de luz" (ESP8266 de firmware-detector-luz/): un
 * dispositivo con su token, el fotoresistor `light_level` y la luz de la
 * cámara (actuador `light`) emparejada con ese sensor. La luz solo puede
 * prender mientras hay una llamada con Jarvis (LightService).
 *
 * Solo se guarda el hash SHA-256 del token. El token en claro vive en
 * firmware-detector-luz/src/secrets.h (gitignored).
 */
const TOKEN_HASH =
  '8951ec9dface2274bc2327febf4029daaa5357b4fa34f6e190d5a45b17c13c08';
const TOKEN_PREFIX = 'jdv_p-Wz';
const DEVICE_NAME = 'Detector de luz';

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
         VALUES (:deviceId, 'light_level', 'Fotoresistor (LDR) de la luz de la cámara')
         RETURNING id`,
        { replacements: { deviceId: device.id }, transaction },
      );

      await sequelize.query(
        `INSERT INTO actuators (device_id, paired_sensor_id, type)
         VALUES (:deviceId, :sensorId, 'light')`,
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
