import { Logger, OnModuleInit } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'http';
import type WebSocket from 'ws';
import {
  RealtimeWsBridgeService,
  type DeviceDisplayState,
} from '../realtime/realtime-ws-bridge.service';
import {
  parseDeviceMessage,
  type DeviceSessionReason,
  type ServerToDeviceMessage,
} from './device-protocol';
import { DevicesRegistryService } from './devices-registry.service';
import { DevicesService } from './devices.service';
import { InteractionsService } from '../home/interactions.service';
import { LiveSessionService } from './live-session.service';
import { AttentionService } from '../home/attention.service';
import { ConsultService } from '../consult/consult.service';
import { DoorService } from '../door/door.service';
import { HomeService } from '../home/home.service';
import { LightService } from './light.service';

let connectionCounter = 0;

/**
 * Gateway WebSocket `/devices` para thin clients ESP32.
 *
 * Autenticación por Bearer token (header o `?token=`). Control en JSON; audio
 * PCM16LE 16 kHz mono en frames binarios.
 */
@WebSocketGateway({ path: '/devices' })
export class DevicesGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit
{
  private readonly logger = new Logger(DevicesGateway.name);
  private readonly bridgeKeys = new Map<WebSocket, string>();
  private readonly deviceIds = new Map<WebSocket, number>();
  /** Conexiones del detector de puerta (`door_contact` en `capabilities`). */
  private readonly doorClients = new Set<WebSocket>();
  /** Conexiones de detectores de luz (para soltarlas al desconectar). */
  private readonly lightSenders = new Map<
    WebSocket,
    (on: boolean) => boolean
  >();

  constructor(
    private readonly devicesService: DevicesService,
    private readonly registry: DevicesRegistryService,
    private readonly realtimeBridge: RealtimeWsBridgeService,
    private readonly interactions: InteractionsService,
    private readonly live: LiveSessionService,
    private readonly attention: AttentionService,
    private readonly consultService: ConsultService,
    private readonly door: DoorService,
    private readonly homeService: HomeService,
    private readonly light: LightService,
  ) {}

  onModuleInit(): void {
    // La puerta no confirmó el cierre: queda en el historial como error.
    this.door.addAlertListener((alert) => {
      void this.interactions.recordError(
        alert.deviceId,
        null,
        'door_not_closed',
        `La puerta no confirmó el cierre (abierta desde ${alert.openSince})`,
      );
    });
  }

  /**
   * Autentica el dispositivo y espera el `hello` inicial.
   *
   * @param client Socket del ESP32.
   * @param req Petición de upgrade HTTP.
   */
  async handleConnection(
    client: WebSocket,
    req: IncomingMessage,
  ): Promise<void> {
    const token = this.extractToken(req);
    const device = token ? await this.devicesService.authenticate(token) : null;

    if (!device) {
      this.logger.warn('Rejected device connection: invalid token');
      client.close(4401, 'Unauthorized');
      return;
    }

    const bridgeKey = `dev-${device.id}-${++connectionCounter}`;
    const previous = this.registry.get(device.id);
    if (previous && previous.socket.readyState === previous.socket.OPEN) {
      this.logger.warn(
        `Device ${device.id} (${device.name}) connected again while it was still online: ` +
          'the old connection is dropped (two boards with the same token?)',
      );
    }
    this.bridgeKeys.set(client, bridgeKey);
    this.deviceIds.set(client, device.id);
    this.registry.register(device.id, client, bridgeKey);

    await this.devicesService.markStatus(device.id, 'idle');
    this.logger.log(`Device connected: ${device.id} (${device.name})`);

    client.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      void this.handleMessage(client, data, isBinary);
    });
  }

  /**
   * Marca offline y cierra cualquier sesión Realtime asociada.
   *
   * @param client Socket del dispositivo.
   */
  async handleDisconnect(client: WebSocket): Promise<void> {
    const bridgeKey = this.bridgeKeys.get(client);
    const deviceId = this.deviceIds.get(client);

    if (deviceId !== undefined) {
      this.live.endByDevice(deviceId, 'La puerta se desconectó');
    }
    if (bridgeKey && this.realtimeBridge.isInCall(bridgeKey)) {
      this.realtimeBridge.end(bridgeKey, 'device_disconnect');
    }

    this.registry.unregister(client);
    if (deviceId !== undefined && bridgeKey) {
      this.door.detach(deviceId, bridgeKey);
    }
    this.doorClients.delete(client);
    if (bridgeKey) {
      this.light.callEnded(bridgeKey);
    }
    const lightSender = this.lightSenders.get(client);
    if (deviceId !== undefined && lightSender) {
      this.light.detach(deviceId, lightSender);
    }
    this.lightSenders.delete(client);
    this.bridgeKeys.delete(client);
    this.deviceIds.delete(client);

    if (deviceId) {
      await this.devicesService.markStatus(deviceId, 'offline');
      this.logger.log(`Device disconnected: ${deviceId}`);
    }
  }

  /**
   * Inicia una llamada saliente hacia un dispositivo online (desde HTTP).
   *
   * @param deviceId Identificador del dispositivo.
   * @param prompt Instrucciones para Jarvis al contestar.
   * @param voice Voz opcional.
   */
  async startInboundCall(
    deviceId: number,
    prompt: string,
    voice?: string,
  ): Promise<boolean> {
    const live = this.registry.get(deviceId);
    if (!live || live.socket.readyState !== live.socket.OPEN) {
      return false;
    }

    const sent = this.registry.send(deviceId, {
      type: 'inbound.start',
      prompt,
      voice,
    });
    if (!sent) {
      return false;
    }

    // El servidor abre Realtime; el firmware solo prepara audio al recibir inbound.start.
    await this.beginSession(live.socket, 'inbound', voice, prompt);
    return true;
  }

  private async handleMessage(
    client: WebSocket,
    data: WebSocket.RawData,
    isBinary: boolean,
  ): Promise<void> {
    const bridgeKey = this.bridgeKeys.get(client);
    const deviceId = this.deviceIds.get(client);
    if (!bridgeKey || !deviceId) {
      return;
    }

    if (isBinary) {
      const pcm = Buffer.isBuffer(data)
        ? data
        : Buffer.from(data as ArrayBuffer);
      // En vista en vivo el micrófono de la puerta va al dueño, no a OpenAI.
      if (this.live.isLive(deviceId)) {
        this.live.deviceAudio(deviceId, pcm);
        return;
      }
      this.realtimeBridge.appendInputAudio(bridgeKey, pcm);
      return;
    }

    const raw =
      typeof data === 'string'
        ? data
        : Buffer.isBuffer(data)
          ? data.toString('utf8')
          : Buffer.from(data as ArrayBuffer).toString('utf8');

    const message = parseDeviceMessage(raw);
    if (!message) {
      this.send(client, {
        type: 'error',
        message: 'Invalid control message',
      });
      return;
    }

    if (message.type === 'hello') {
      await this.devicesService.markStatus(deviceId, 'idle', {
        firmwareVersion: message.firmwareVersion,
      });
      const device = await this.devicesService.findById(deviceId);
      this.send(client, {
        type: 'hello.ack',
        deviceId: device.id,
        name: device.name,
        serverTime: new Date().toISOString(),
      });
      this.send(client, { type: 'display.set', state: 'idle' });
      // Solo el detector de puerta (servo + sensor magnético, `door_contact`)
      // recibe órdenes de abrir/cerrar; el timbre y la cámara no.
      if (
        message.capabilities?.includes('door_contact') &&
        !this.doorClients.has(client)
      ) {
        this.doorClients.add(client);
        this.door.attach(
          deviceId,
          bridgeKey,
          (command) => this.send(client, command),
          true,
        );
      }
      if (
        message.capabilities?.includes('light') &&
        !this.lightSenders.has(client)
      ) {
        const sender = (on: boolean) =>
          this.send(client, { type: 'light.set', on });
        this.lightSenders.set(client, sender);
        this.light.attach(deviceId, sender);
      }
      return;
    }

    if (message.type === 'session.request') {
      // Un visitante que toca tiene prioridad sobre la vista en vivo del dueño.
      this.live.endByDevice(deviceId, 'Alguien tocó el timbre');
      await this.beginSession(
        client,
        message.reason,
        message.voice,
        undefined,
        typeof message.id_interaccion === 'number'
          ? message.id_interaccion
          : undefined,
      );
      return;
    }

    if (message.type === 'session.end') {
      if (this.live.isLive(deviceId)) {
        // El botón físico en vista en vivo = tocar el timbre, no colgar.
        this.live.endByDevice(deviceId, 'Alguien tocó el timbre');
        if (message.reason === 'button') {
          await this.beginSession(client, 'button', undefined, undefined);
        }
        return;
      }
      this.realtimeBridge.end(bridgeKey, message.reason ?? 'client_end');
      await this.devicesService.markStatus(deviceId, 'idle');
      return;
    }

    if (message.type === 'door.state') {
      if (message.state === 'open' || message.state === 'closed') {
        this.door.report(deviceId, message.state, 'servo');
      }
      return;
    }

    if (message.type === 'telemetry') {
      if (message.sensor === 'door_contact') {
        const value = message.value ? 1 : 0;
        this.door.report(deviceId, value ? 'open' : 'closed', 'contact');
        // El firmware solo manda al cambiar (y tras `hello`): cada una se guarda.
        await this.homeService
          .recordReading(deviceId, 'door_contact', value, message.unit)
          .catch((error: unknown) => {
            const reason =
              error instanceof Error ? error.message : String(error);
            this.logger.warn(
              `door_contact reading not saved (${deviceId}): ${reason}`,
            );
          });
        return;
      }
      if (message.sensor === 'light_level') {
        // Solo interesa durante una llamada (es cuando la luz puede prender).
        if (this.light.isOn() && Number.isFinite(message.value)) {
          await this.homeService
            .recordReading(deviceId, 'light_level', message.value, message.unit)
            .catch((error: unknown) => {
              const reason =
                error instanceof Error ? error.message : String(error);
              this.logger.warn(
                `light_level reading not saved (${deviceId}): ${reason}`,
              );
            });
        }
        return;
      }
      this.logger.debug(
        `Telemetry from device ${deviceId}: ${message.sensor}=${message.value}`,
      );
    }
  }

  private async beginSession(
    client: WebSocket,
    reason: DeviceSessionReason,
    voice?: string,
    inboundPrompt?: string,
    apiInteractionId?: number,
  ): Promise<void> {
    const bridgeKey = this.bridgeKeys.get(client);
    const deviceId = this.deviceIds.get(client);
    if (!bridgeKey || !deviceId) {
      return;
    }

    if (this.realtimeBridge.isInCall(bridgeKey)) {
      this.send(client, {
        type: 'error',
        message: 'Already in a call',
      });
      return;
    }

    // El modo de atención se decide al inicio y queda anotado en la visita.
    const attention = await this.resolveAttention(reason);
    const note = !attention
      ? undefined
      : !attention.ownerAvailable
        ? 'no molestar'
        : attention.ringFirst
          ? 'sonó primero'
          : undefined;
    // Cada sesión del dispositivo queda en el historial de visitas.
    await this.interactions.startVisit(
      bridgeKey,
      deviceId,
      reason,
      note,
      apiInteractionId,
    );
    // Si está oscuro, la luz de la cámara prende mientras dure la llamada.
    this.light.callStarted(bridgeKey);

    try {
      await this.realtimeBridge.start(
        bridgeKey,
        {
          onAudioOut: (pcm16k) => {
            if (client.readyState === client.OPEN) {
              client.send(pcm16k);
            }
          },
          onDisplay: (state: DeviceDisplayState) => {
            this.send(client, { type: 'display.set', state });
          },
          onSessionReady: () => {
            this.send(client, { type: 'session.ready', reason });
          },
          onSessionEnd: (endReason) => {
            this.light.callEnded(bridgeKey);
            this.send(client, { type: 'session.end', reason: endReason });
            void this.devicesService.markStatus(deviceId, 'idle');
            void this.interactions.endVisit(bridgeKey);
          },
          onError: (message) => {
            void this.interactions.recordError(
              deviceId,
              bridgeKey,
              'realtime',
              message,
            );
            this.send(client, { type: 'error', message });
            this.send(client, { type: 'display.set', state: 'error' });
          },
          onControl: (message) => {
            this.send(client, message);
          },
        },
        {
          reason,
          voice,
          inboundPrompt,
          attention,
        },
      );
      await this.devicesService.markStatus(deviceId, 'in_call');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to start session';
      this.light.callEnded(bridgeKey);
      await this.interactions.recordError(
        deviceId,
        bridgeKey,
        'session_start',
        message,
      );
      await this.interactions.endVisit(bridgeKey);
      this.send(client, { type: 'error', message });
      this.send(client, { type: 'display.set', state: 'error' });
    }
  }

  /**
   * Modo de atención solo para el timbre físico. Si el modo es "suena primero"
   * pero no hay ninguna pestaña de la app abierta, no tiene sentido esperar:
   * atiende la IA de inmediato.
   */
  private async resolveAttention(reason: DeviceSessionReason) {
    if (reason !== 'button') {
      return undefined;
    }
    const settings = await this.attention.get();
    return {
      ringFirst:
        settings.mode === 'ring_first' && this.consultService.hasViewers(),
      ringMs: settings.ringSeconds * 1000,
      ownerAvailable: settings.mode !== 'ai_only',
    };
  }

  private extractToken(req: IncomingMessage): string | null {
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim();
    }
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      return url.searchParams.get('token');
    } catch {
      return null;
    }
  }

  private send(client: WebSocket, message: ServerToDeviceMessage): boolean {
    if (client.readyState !== client.OPEN) {
      return false;
    }
    client.send(JSON.stringify(message));
    return true;
  }
}
