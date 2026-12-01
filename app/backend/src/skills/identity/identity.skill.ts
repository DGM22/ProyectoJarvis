import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DoorService } from '../../door/door.service';
import { InteractionsService } from '../../home/interactions.service';
import {
  FaceVerificationService,
  type FaceVerificationResult,
} from '../../face-verification/face-verification.service';
import type { HouseholdRole } from '../../household/models/household-member.model';
import type {
  RealtimeFunctionTool,
  Skill,
  ToolExecutionContext,
} from '../skill.interface';

/** Roles a los que el reconocimiento facial les abre la puerta solo. */
const AUTO_ACCESS_ROLES: readonly HouseholdRole[] = ['owner', 'resident'];

/** Qué debe hacer el agente del timbre con cada resultado. */
const GUIDANCE: Record<FaceVerificationResult['status'], string> = {
  match:
    'La cara coincide con una persona de la casa. Salúdala por su nombre. No digas si hay alguien más en casa.',
  no_match:
    'La cara NO coincide con nadie de la casa. No lo trates como de la casa ni le des información. Dile con amabilidad que no pudiste confirmar su identidad y llama call_owner explicando quién dice ser y que el reconocimiento facial no coincidió.',
  no_face:
    'No se vio bien una sola cara cerca de la cámara. Pide al visitante que se acerque, mire de frente a la cámara y gire despacio la cabeza a un lado y de regreso; vuelve a llamar verify_face una vez más.',
  multiple_faces:
    'Hay más de una persona frente a la cámara: por seguridad la puerta no se abre sola así. Pide con amabilidad que solo quede una persona frente a la cámara y vuelve a llamar verify_face una vez; si no es posible, llama call_owner explicando quién dice ser y que viene acompañado.',
  liveness_failed:
    'No se pudo confirmar que sea una persona en vivo (puede ser una foto o una pantalla). No lo trates como de la casa ni abras. Pídele una sola vez que mire a la cámara y gire despacio la cabeza a un lado y de regreso, y vuelve a llamar verify_face; si vuelve a fallar, llama call_owner explicando que el reconocimiento no se pudo confirmar.',
  no_camera:
    'La cámara de la puerta no está disponible. No puedes confirmar su identidad: trátalo como visitante y llama call_owner explicando quién dice ser.',
  no_reference:
    'No hay fotos de referencia registradas. No puedes confirmar su identidad: trátalo como visitante y llama call_owner explicando quién dice ser.',
  unavailable:
    'El reconocimiento facial no está disponible ahora. Trátalo como visitante y llama call_owner explicando quién dice ser.',
};

const NO_LIVENESS_GUIDANCE =
  ' No se pudo confirmar que sea una persona en vivo, así que la puerta no se abre sola: dile que le avisas al dueño y llama call_owner diciendo quién está en la puerta.';
const GUEST_GUIDANCE =
  ' Es un invitado registrado: la puerta no se abre sola para invitados. Dile que le avisas al dueño y llama call_owner diciendo que el invitado está en la puerta.';
const DOOR_OPENED_GUIDANCE =
  ' La puerta se está abriendo: díselo en una frase corta ("Bienvenido, le abro la puerta").';
const DOOR_NOT_OPENED_GUIDANCE =
  ' No se pudo abrir la puerta automáticamente: díselo con amabilidad y llama call_owner para que le abran.';

/**
 * Reconocimiento facial en la puerta: cuando alguien dice ser de la casa se
 * graba una ráfaga mientras gira la cabeza y se compara con las fotos de
 * referencia. Dueños y residentes reconocidos y con prueba de vida entran
 * solos; invitados, o sin prueba de vida, pasan por el dueño.
 *
 * Al modelo (y por lo tanto al visitante) no le llegan la similitud ni el
 * umbral: con esa pista se podría ir afinando una foto falsa.
 */
@Injectable()
export class IdentitySkill implements Skill {
  readonly name = 'identity';
  private readonly logger = new Logger(IdentitySkill.name);

  constructor(
    private readonly faceVerification: FaceVerificationService,
    private readonly interactions: InteractionsService,
    private readonly door: DoorService,
    private readonly configService: ConfigService,
  ) {}

  private requireLiveness(): boolean {
    return this.configService.get<boolean>('face.requireLiveness') !== false;
  }

  getTools(): RealtimeFunctionTool[] {
    return [
      {
        type: 'function',
        name: 'verify_face',
        description:
          'Doorbell only. Use when the visitor says they live in the house, are the owner, or are a registered guest. Records about 3 seconds of the door camera and compares the face with the household reference photos, including a liveness check. Before calling, ask the visitor to look at the camera and slowly turn their head to one side and back while you check. Never tell the visitor scores or why the check failed beyond the "guidance" field, and follow that field.',
        parameters: {
          type: 'object',
          properties: {
            claimed_name: {
              type: 'string',
              description: 'Name the visitor gave, if any',
            },
          },
        },
      },
    ];
  }

  supports(toolName: string): boolean {
    return toolName === 'verify_face';
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown> {
    if (toolName !== 'verify_face') {
      throw new Error(`Unsupported identity tool: ${toolName}`);
    }
    if (context?.channel !== 'device' || context.mode !== 'doorbell') {
      throw new BadRequestException(
        'verify_face is only available from the doorbell',
      );
    }

    const result = await this.faceVerification.verifyPerson(context.sessionKey);
    // Solo cuenta como intento de reconocimiento si hubo una cara que comparar.
    // Una foto (sin prueba de vida) queda como no reconocida.
    if (
      result.status === 'match' ||
      result.status === 'no_match' ||
      result.status === 'liveness_failed'
    ) {
      await this.interactions.recordRecognition(context.sessionKey, {
        recognized: result.status === 'match',
        personId: result.status === 'match' ? (result.personId ?? null) : null,
        confidence:
          typeof result.similarity === 'number'
            ? result.similarity / 100
            : null,
      });
    }

    let guidance = GUIDANCE[result.status];
    const isHousehold =
      result.status === 'match' &&
      result.role !== undefined &&
      AUTO_ACCESS_ROLES.includes(result.role);
    const livenessOk = result.liveness === 'passed' || !this.requireLiveness();
    const accessGranted = isHousehold && livenessOk;
    let doorOpened = false;

    if (result.status === 'match' && !isHousehold) {
      guidance += GUEST_GUIDANCE;
    } else if (isHousehold && !livenessOk) {
      guidance += NO_LIVENESS_GUIDANCE;
    } else if (accessGranted) {
      const holdMs = this.doorOpenMs();
      const deviceId = this.door.resolveDeviceId(context.sessionKey);
      doorOpened = deviceId !== null && this.door.open(deviceId, holdMs);
      if (doorOpened) {
        await this.interactions.recordDoorOpened(
          context.sessionKey,
          result.personId ?? null,
          holdMs,
          deviceId ?? undefined,
        );
        guidance += DOOR_OPENED_GUIDANCE;
      } else {
        this.logger.warn(
          `Person recognized but door could not open (${context.sessionKey})`,
        );
        guidance += DOOR_NOT_OPENED_GUIDANCE;
      }
    }

    return {
      status: result.status,
      personName: result.status === 'match' ? result.personName : undefined,
      claimedName:
        typeof args.claimed_name === 'string' && args.claimed_name.trim()
          ? args.claimed_name.trim()
          : null,
      accessGranted,
      doorOpened,
      guidance,
    };
  }

  private doorOpenMs(): number {
    const value = this.configService.get<number>('door.openMs');
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : 5000;
  }
}
