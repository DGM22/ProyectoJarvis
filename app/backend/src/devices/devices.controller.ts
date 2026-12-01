import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CurrentUser } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.service';
import {
  FaceVerificationService,
  type FaceVerificationStatus,
} from '../face-verification/face-verification.service';
import { ConsultService } from '../consult/consult.service';
import { DoorService } from '../door/door.service';
import { InteractionsService } from '../home/interactions.service';
import { CameraHubService } from './camera-hub.service';
import { DevicesGateway } from './devices.gateway';
import { DevicesRegistryService } from './devices-registry.service';
import { DevicesService } from './devices.service';

type CreateDeviceBody = {
  name?: string;
};

type OpenDoorBody = {
  deviceId?: number;
  /** Consulta del timbre en curso: abre esa puerta y lo anota en la visita. */
  consultId?: string;
  /** Ráfaga de la cámara frontal del celular (JPEG en base64) girando la cabeza. */
  faceFrames?: unknown;
};

/** Ráfaga del celular: suficientes frames para la prueba de vida, sin abusar. */
const MAX_FACE_FRAMES = 8;
const MAX_FACE_FRAME_BYTES = 400 * 1024;

/** Por qué no se abrió, en palabras para el dueño. */
const FACE_REJECTION: Record<
  Exclude<FaceVerificationStatus, 'match'>,
  string
> = {
  no_match: 'Tu cara no coincide con tu foto de referencia.',
  no_face: 'No se vio bien tu cara. Acércate y busca buena luz.',
  multiple_faces: 'Se ve más de una cara. Ponte solo frente a la cámara.',
  liveness_failed:
    'No se pudo validar tu cara. Mira de frente a la cámara con buena luz.',
  no_camera: 'No llegó la imagen de tu cámara.',
  no_reference:
    'No tienes foto de referencia. Súbela en Ajustes → Casa para poder abrir.',
  unavailable: 'El reconocimiento facial no está disponible ahora.',
};

function decodeFaceFrames(value: unknown): Buffer[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestException(
      'Para abrir la puerta hay que validar tu cara.',
    );
  }
  if (value.length > MAX_FACE_FRAMES) {
    throw new BadRequestException('Demasiados frames.');
  }
  return value.map((frame) => {
    if (typeof frame !== 'string') {
      throw new BadRequestException('Frame inválido.');
    }
    const base64 = frame.replace(/^data:image\/jpeg;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_FACE_FRAME_BYTES) {
      throw new BadRequestException('Frame inválido.');
    }
    return buffer;
  });
}

type CallDeviceBody = {
  prompt?: string;
  voice?: string;
};

/**
 * API HTTP para aprovisionar dispositivos y disparar llamadas inbound
 * (panel Config / futuro motor de alertas de sensores).
 */
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devicesService: DevicesService,
    private readonly registry: DevicesRegistryService,
    private readonly devicesGateway: DevicesGateway,
    private readonly cameraHub: CameraHubService,
    private readonly door: DoorService,
    private readonly consultService: ConsultService,
    private readonly interactions: InteractionsService,
    private readonly configService: ConfigService,
    private readonly faceVerification: FaceVerificationService,
  ) {}

  /** Lista dispositivos con flag `online` en tiempo real. */
  @Get()
  async list() {
    const devices = await this.devicesService.list();
    return devices.map((device) =>
      this.devicesService.toPublicDto(
        device,
        this.registry.isOnline(device.id),
        this.cameraHub.isCameraOnline(device.id),
      ),
    );
  }

  /** Crea un dispositivo y devuelve el token en claro una sola vez. */
  @Post()
  async create(@Body() body: CreateDeviceBody) {
    const name = body.name?.trim() || 'Jarvis Device';
    const { device, token } = await this.devicesService.create(name);
    return {
      ...this.devicesService.toPublicDto(device, false),
      token,
    };
  }

  @Get(':id')
  async getOne(@Param('id', ParseIntPipe) id: number) {
    const device = await this.devicesService.findById(id);
    return this.devicesService.toPublicDto(
      device,
      this.registry.isOnline(device.id),
      this.cameraHub.isCameraOnline(device.id),
    );
  }

  /** Rota el token WS; el anterior deja de autenticar. */
  @Post(':id/rotate-token')
  async rotateToken(@Param('id', ParseIntPipe) id: number) {
    const { device, token } = await this.devicesService.rotateToken(id);
    return {
      ...this.devicesService.toPublicDto(
        device,
        this.registry.isOnline(device.id),
      ),
      token,
    };
  }

  /**
   * Llama al dispositivo online: Jarvis contesta con voz en el ESP32.
   * Es el mismo gancho que usarán alertas de sensores más adelante.
   */
  @Post(':id/call')
  async call(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CallDeviceBody,
  ) {
    const device = await this.devicesService.findById(id);
    if (!this.registry.isOnline(device.id)) {
      throw new ServiceUnavailableException(
        'Device is offline; power it on and wait for WS hello',
      );
    }

    const prompt =
      body.prompt?.trim() ||
      'El usuario te está llamando desde la app web de Jarvis. Salúdalo brevemente en español y pregunta en qué puedes ayudar.';

    const started = await this.devicesGateway.startInboundCall(
      device.id,
      prompt,
      body.voice,
    );
    if (!started) {
      throw new ServiceUnavailableException('Could not reach device socket');
    }

    return {
      ok: true,
      deviceId: device.id,
      message: 'Inbound call started',
    };
  }

  /**
   * Abre la puerta desde la app (botón, no la IA). Antes valida con la cámara
   * frontal del celular que quien lo pide es el usuario de la sesión (su cara
   * contra su foto de referencia). Después es el mismo camino que la skill
   * `open_door`: el servo abre `door.openMs` y se valida el cierre. Siempre se
   * abre el servo del detector de puerta (el `deviceId` del body se ignora).
   */
  @Post('door/open')
  async openDoor(
    @Body() body: OpenDoorBody,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    if (!user) {
      throw new ForbiddenException();
    }
    const frames = decodeFaceFrames(body.faceFrames);
    const face = await this.faceVerification.verifyAppUser(
      `app:${user.id}`,
      user.personId,
      frames,
    );
    // Sin prueba de vida medible (Rekognition) basta la cara + la sesión;
    // si se midió y falló, no se abre.
    if (face.status !== 'match' || face.liveness === 'failed') {
      const status = face.status === 'match' ? 'liveness_failed' : face.status;
      throw new ForbiddenException({
        reason: status,
        message: FACE_REJECTION[status],
      });
    }

    const consultId = body.consultId?.trim() || undefined;
    const sessionKey = consultId
      ? this.consultService.doorbellSessionKey(consultId)
      : null;
    // Siempre el servo del detector de puerta, venga o no un `deviceId` en el body.
    const deviceId = this.door.resolveDeviceId();

    const holdMs = this.doorOpenMs();
    if (deviceId === null || !this.door.open(deviceId, holdMs)) {
      throw new ServiceUnavailableException(
        'La puerta no está conectada; no se pudo abrir.',
      );
    }
    await this.interactions.recordRemoteDoorOpened(
      deviceId,
      sessionKey,
      holdMs,
    );
    return {
      ok: true,
      deviceId,
      secondsOpen: Math.round(holdMs / 1000),
    };
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.devicesService.findById(id);
    const live = this.registry.get(id);
    if (live) {
      try {
        live.socket.close(4001, 'deleted');
      } catch {
        // ignore
      }
    }
    const { archived } = await this.devicesService.delete(id);
    return { ok: true, archived };
  }

  private doorOpenMs(): number {
    const value = this.configService.get<number>('door.openMs');
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : 5000;
  }
}
