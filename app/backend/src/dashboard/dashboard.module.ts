import { Module } from '@nestjs/common';
import { DashboardSyncService } from './dashboard-sync.service';

/** Copia del historial a la base MySQL que lee el tablero. */
@Module({
  providers: [DashboardSyncService],
})
export class DashboardModule {}
