import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsultService } from '../../consult/consult.service';
import { DoorService } from '../../door/door.service';
import { InteractionsService } from '../../home/interactions.service';
import type {
  RealtimeFunctionTool,
  Skill,
  ToolExecutionContext,
} from '../skill.interface';

/**
 * Puerta desde la app: abrir a petición de alguien de la casa (`open_door`)
 * y asegurar/validar que quedó cerrada (`secure_door`). El visitante nunca
 * puede pedirlas: desde el timbre la puerta solo la abre `verify_face`.
 */
@Injectable()
export class DoorSkill implements Skill {
  readonly name = 'door';

  constructor(
    private readonly door: DoorService,
    private readonly consultService: ConsultService,
    private readonly interactions: InteractionsService,
    private readonly configService: ConfigService,
  ) {}

  getTools(): RealtimeFunctionTool[] {
    return [
      {
        type: 'function',
        name: 'open_door',
        description:
          'Open the front door for a few seconds; it closes by itself and the system validates the close. Only when the person in the app explicitly asks to open it ("ábrele", "abre la puerta").',
        parameters: {
          type: 'object',
          properties: {
            consult_id: {
              type: 'string',
              description:
                'Optional consult id; defaults to the active doorbell consult',
            },
          },
        },
      },
      {
        type: 'function',
        name: 'secure_door',
        description:
          'Make sure the front door is closed: if it is not confirmed closed, sends the close command and waits for the device to confirm. Use when asked "¿está cerrada la puerta?", "ciérrala", "asegura la puerta".',
        parameters: { type: 'object', properties: {} },
      },
    ];
  }

  supports(toolName: string): boolean {
    return toolName === 'open_door' || toolName === 'secure_door';
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown> {
    if (context?.channel !== 'web') {
      throw new BadRequestException(
        `${toolName} is only available from the app`,
      );
    }

    const consultId =
      typeof args.consult_id === 'string' && args.consult_id.trim()
        ? args.consult_id.trim()
        : context.consultId;
    const sessionKey = this.consultService.doorbellSessionKey(consultId);
    const deviceId = this.door.resolveDeviceId(sessionKey);
    if (deviceId === null) {
      return {
        ok: false,
        reason: 'device_offline',
        message: 'La puerta no está conectada; no puedo controlarla ahora.',
      };
    }

    if (toolName === 'open_door') {
      const holdMs = this.doorOpenMs();
      if (!this.door.open(deviceId, holdMs)) {
        return {
          ok: false,
          reason: 'device_offline',
          message: 'La puerta no respondió.',
        };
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
        message: `Puerta abierta ${Math.round(holdMs / 1000)} segundos; se cierra sola y se valida el cierre.`,
      };
    }

    if (toolName === 'secure_door') {
      const result = await this.door.secure(deviceId);
      if (!result) {
        return {
          ok: false,
          reason: 'device_offline',
          message: 'La puerta no está conectada.',
        };
      }
      return {
        ok: result.verifiedClosed,
        ...result,
        message: result.verifiedClosed
          ? 'La puerta está cerrada (confirmado por el dispositivo).'
          : result.closeSent
            ? 'Mandé cerrar la puerta, pero el dispositivo no confirmó el cierre. Revísala.'
            : 'No pude mandar la orden de cerrar.',
      };
    }

    throw new Error(`Unsupported door tool: ${toolName}`);
  }

  private doorOpenMs(): number {
    const value = this.configService.get<number>('door.openMs');
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : 5000;
  }
}
