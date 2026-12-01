import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { CameraHubModule } from '../devices/camera-hub.module';
import { AlertsController } from './alerts.controller';
import { AlertsGateway } from './alerts.gateway';
import { AlertsService } from './alerts.service';
import { DoorVisionService } from './door-vision.service';
import { SecurityAlert } from './security-alert.model';

/**
 * Amenazas en la puerta (alerta con foto) y lo que "ve" Jarvis por la cámara.
 * Solo depende de la cámara para que skills y realtime lo importen sin ciclos.
 */
@Module({
  imports: [SequelizeModule.forFeature([SecurityAlert]), CameraHubModule],
  controllers: [AlertsController],
  providers: [AlertsService, AlertsGateway, DoorVisionService],
  exports: [AlertsService, DoorVisionService],
})
export class AlertsModule {}
