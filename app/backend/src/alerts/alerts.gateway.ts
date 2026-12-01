import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'http';
import type WebSocket from 'ws';
import { AuthService } from '../auth/auth.service';
import { AlertsService } from './alerts.service';

/** WebSocket `/alerts`: las amenazas en la puerta llegan aquí al instante. */
@WebSocketGateway({ path: '/alerts', cors: true })
export class AlertsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(AlertsGateway.name);

  constructor(
    private readonly alerts: AlertsService,
    private readonly authService: AuthService,
  ) {}

  async handleConnection(
    client: WebSocket,
    req: IncomingMessage,
  ): Promise<void> {
    const user = await this.authService.userFromRequest(req);
    if (!user) {
      client.close(4401, 'Unauthorized');
      return;
    }
    await this.alerts.addViewer(client);
    this.logger.debug('Alerts viewer connected');
  }

  handleDisconnect(client: WebSocket): void {
    this.alerts.removeViewer(client);
  }
}
