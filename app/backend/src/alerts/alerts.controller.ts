import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.service';
import { CurrentUser } from '../auth/auth.decorators';
import { AlertsService, type SecurityAlertView } from './alerts.service';

/** Alertas de amenaza: lista, foto y "ya la vi". */
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list(
    @Query('limit') limit?: string,
    @Query('pending') pending?: string,
  ): Promise<SecurityAlertView[]> {
    const parsed = Number.parseInt(limit ?? '', 10);
    return this.alerts.list(
      Number.isFinite(parsed) ? parsed : 30,
      pending === '1',
    );
  }

  @Get(':id/photo')
  async photo(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    const jpeg = await this.alerts.photo(id);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(jpeg);
  }

  @Post(':id/ack')
  acknowledge(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ): Promise<SecurityAlertView> {
    return this.alerts.acknowledge(id, user.personId);
  }
}
