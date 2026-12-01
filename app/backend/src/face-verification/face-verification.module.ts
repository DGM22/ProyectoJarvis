import { Module } from '@nestjs/common';
import { CameraHubModule } from '../devices/camera-hub.module';
import { HouseholdModule } from '../household/household.module';
import { ConfigService } from '@nestjs/config';
import { createFaceComparer, FACE_COMPARER } from './face-comparer';
import { FaceVerificationService } from './face-verification.service';

/** Reconocimiento facial en el timbre (cámara + servicio local o Rekognition). */
@Module({
  imports: [CameraHubModule, HouseholdModule],
  providers: [
    {
      provide: FACE_COMPARER,
      useFactory: createFaceComparer,
      inject: [ConfigService],
    },
    FaceVerificationService,
  ],
  exports: [FaceVerificationService],
})
export class FaceVerificationModule {}
