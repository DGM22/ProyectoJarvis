import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { ConsultModule } from '../consult/consult.module';
import { CameraHubModule } from '../devices/camera-hub.module';
import { DoorModule } from '../door/door.module';
import { FaceVerificationModule } from '../face-verification/face-verification.module';
import { HomeModule } from '../home/home.module';
import { CallSkill } from './call/call.skill';
import { ConsultSkill } from './consult/consult.skill';
import { DoorSkill } from './door/door.skill';
import { IdentitySkill } from './identity/identity.skill';
import { SecuritySkill } from './security/security.skill';
import { SKILLS } from './skill.interface';
import { ThreatSkill } from './threat/threat.skill';
import { SkillsRegistryService } from './skills-registry.service';

/**
 * Registra las skills de seguridad y el registro que las despacha.
 *
 * El provider `SKILLS` agrupa todas las instancias en un arreglo para que
 * `SkillsRegistryService` no dependa de cada skill por separado.
 */
@Module({
  imports: [
    AlertsModule,
    ConsultModule,
    CameraHubModule,
    DoorModule,
    FaceVerificationModule,
    HomeModule,
  ],
  providers: [
    IdentitySkill,
    DoorSkill,
    ConsultSkill,
    SecuritySkill,
    ThreatSkill,
    CallSkill,
    {
      provide: SKILLS,
      useFactory: (
        identitySkill: IdentitySkill,
        doorSkill: DoorSkill,
        consultSkill: ConsultSkill,
        securitySkill: SecuritySkill,
        threatSkill: ThreatSkill,
        callSkill: CallSkill,
      ) => [
        identitySkill,
        doorSkill,
        consultSkill,
        securitySkill,
        threatSkill,
        callSkill,
      ],
      inject: [
        IdentitySkill,
        DoorSkill,
        ConsultSkill,
        SecuritySkill,
        ThreatSkill,
        CallSkill,
      ],
    },
    SkillsRegistryService,
  ],
  exports: [SkillsRegistryService],
})
export class SkillsModule {}
