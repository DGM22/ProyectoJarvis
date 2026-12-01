import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { ConsultModule } from '../consult/consult.module';
import { HomeModule } from '../home/home.module';
import { HouseholdModule } from '../household/household.module';
import { SkillsModule } from '../skills/skills.module';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';
import { RealtimeSessionConfigService } from './realtime-session-config.service';
import { RealtimeWsBridgeService } from './realtime-ws-bridge.service';
import { RealtimeSidebandService } from './sideband/realtime-sideband.service';

/** Agrupa el handshake de voz con OpenAI y sus puentes (WebRTC + WS). */
@Module({
  imports: [
    SkillsModule,
    HouseholdModule,
    ConsultModule,
    HomeModule,
    AlertsModule,
  ],
  controllers: [RealtimeController],
  providers: [
    RealtimeService,
    RealtimeSessionConfigService,
    RealtimeSidebandService,
    RealtimeWsBridgeService,
  ],
  exports: [RealtimeSessionConfigService, RealtimeWsBridgeService],
})
export class RealtimeModule {}
