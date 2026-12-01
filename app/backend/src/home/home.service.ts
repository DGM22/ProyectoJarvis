import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Actuator } from './models/actuator.model';
import { SensorReading } from './models/sensor-reading.model';
import { Sensor, type SensorName } from './models/sensor.model';

/** Sensores que trae cada dispositivo de puerta (el contacto, para después). */
const DEFAULT_SENSORS: ReadonlyArray<[SensorName, string]> = [
  ['doorbell_button', 'Botón del timbre'],
  ['camera', 'Cámara de la puerta'],
  ['microphone', 'Micrófono INMP441'],
  ['door_contact', 'Sensor magnético de la puerta (pendiente de instalar)'],
];

/**
 * Inventario físico de la casa (sensores y actuadores por dispositivo). Base
 * para registrar interacciones, lecturas y activaciones.
 */
@Injectable()
export class HomeService {
  constructor(
    @InjectModel(Sensor) private readonly sensorModel: typeof Sensor,
    @InjectModel(Actuator) private readonly actuatorModel: typeof Actuator,
    @InjectModel(SensorReading)
    private readonly readingModel: typeof SensorReading,
  ) {}

  /** Crea los sensores y la bocina por defecto de un dispositivo (idempotente). */
  async ensureDeviceDefaults(deviceId: number): Promise<void> {
    for (const [name, description] of DEFAULT_SENSORS) {
      await this.sensorModel.findOrCreate({
        where: { deviceId, name },
        defaults: { deviceId, name, description },
      });
    }
    const microphone = await this.findSensor(deviceId, 'microphone');
    await this.actuatorModel.findOrCreate({
      where: { deviceId, type: 'speaker' },
      defaults: { deviceId, type: 'speaker', pairedSensorId: microphone?.id ?? null },
    });
  }

  findSensor(deviceId: number, name: SensorName): Promise<Sensor | null> {
    return this.sensorModel.findOne({ where: { deviceId, name } });
  }

  /**
   * Guarda una lectura del sensor `name` del dispositivo (p. ej. el contacto
   * magnético 1 = abierta, 0 = cerrada).
   *
   * @returns `false` si el dispositivo no tiene ese sensor registrado.
   */
  async recordReading(
    deviceId: number,
    name: SensorName,
    value: number,
    unit?: string | null,
  ): Promise<boolean> {
    const sensor = await this.findSensor(deviceId, name);
    if (!sensor) {
      return false;
    }
    await this.readingModel.create({
      sensorId: sensor.id,
      value,
      unit: unit ?? null,
    });
    return true;
  }
}
