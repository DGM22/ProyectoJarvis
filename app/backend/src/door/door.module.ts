import { Module } from '@nestjs/common';
import { DoorService } from './door.service';

/**
 * Estado y órdenes de la puerta. Sin dependencias para que lo usen tanto el
 * gateway del ESP32 como las skills sin ciclos entre módulos.
 */
@Module({
  providers: [DoorService],
  exports: [DoorService],
})
export class DoorModule {}
