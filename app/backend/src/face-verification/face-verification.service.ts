import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CameraHubService } from '../devices/camera-hub.service';
import {
  HouseholdService,
  type MemberFacePhoto,
} from '../household/household.service';
import type { HouseholdRole } from '../household/models/household-member.model';
import {
  FACE_COMPARER,
  type FaceComparer,
  type FrameAnalysis,
} from './face-comparer';

export type FaceVerificationStatus =
  | 'match'
  | 'no_match'
  | 'no_face'
  | 'multiple_faces'
  | 'liveness_failed'
  | 'no_camera'
  | 'no_reference'
  | 'unavailable';

/**
 * `passed`: la cabeza giró de verdad (no es una foto). `unsupported`: el
 * proveedor no mide el giro (Rekognition), así que no hay prueba de vida.
 */
export type LivenessResult = 'passed' | 'failed' | 'unsupported';

export interface FaceVerificationResult {
  status: FaceVerificationStatus;
  /** Persona con la que coincidió (solo en `match`). */
  personName?: string;
  /** `people.id` con el que coincidió (solo en `match`). */
  personId?: number;
  /** Rol de la persona reconocida: decide si se abre la puerta. */
  role?: HouseholdRole;
  /** Mejor similitud obtenida, redondeada a un decimal. Nunca va al visitante. */
  similarity?: number;
  threshold: number;
  liveness?: LivenessResult;
  cameraDeviceId?: number;
  capturedAt?: string;
}

/** Ráfaga que se graba mientras el visitante gira la cabeza (~6 FPS en llamada). */
export const BURST_MS = 3500;
export const BURST_FRAMES = 8;
/** Frames que deben superar el umbral: un frame suelto no basta. */
export const MIN_MATCH_FRAMES = 2;
/** Cara más chica que esto (px) es demasiado lejana para decidir. */
export const MIN_FACE_WIDTH = 60;
/**
 * Otra cara cuenta como acompañante si mide al menos esta fracción de la
 * principal: alguien justo detrás sí, un peatón al fondo de la calle no.
 */
export const COMPANION_FACE_RATIO = 0.4;

/**
 * Valores calibrados el 2026-11-04 con SFace (ver README):
 * - Giro: una foto inclinada ±45° frente a la cámara movió el yaw 0.18 en
 *   total; los giros reales de cabeza van de ±0.25 a ±0.67. Se pide 0.22
 *   (antes 0.3): un giro corto y natural basta, una foto sigue sin pasar.
 * - Misma persona: una cara girada contra la frontal de otra persona nunca
 *   pasó de 30.2 (590 pares); contra la de la misma persona, el 97% ≥ 35.
 */
const DEFAULT_MIN_YAW_RANGE = 0.22;
const DEFAULT_SAME_PERSON_FLOOR = 35;

/**
 * Reconoce a quien está en la puerta: graba una ráfaga mientras gira la
 * cabeza y la compara contra las fotos de referencia de la casa.
 *
 * Reglas de seguridad (todas deben cumplirse para `match`):
 * - En ningún frame hay más de una cara (nadie se cuela detrás).
 * - Al menos `MIN_MATCH_FRAMES` frames superan el umbral con la misma persona.
 * - Prueba de vida: entre los frames que siguen siendo esa persona, la cabeza
 *   gira al menos `minYawRange`. Una foto o pantalla no gira en 3D.
 *
 * IdentitySkill decide el acceso según el rol y la prueba de vida.
 */
@Injectable()
export class FaceVerificationService {
  private readonly logger = new Logger(FaceVerificationService.name);
  private readonly minYawRange: number;
  private readonly samePersonFloor: number;

  constructor(
    @Inject(FACE_COMPARER) private readonly comparer: FaceComparer,
    private readonly cameraHub: CameraHubService,
    private readonly householdService: HouseholdService,
    configService: ConfigService,
  ) {
    this.minYawRange = positiveOr(
      configService.get<number>('face.minYawRange'),
      DEFAULT_MIN_YAW_RANGE,
    );
    this.samePersonFloor = positiveOr(
      configService.get<number>('face.samePersonFloor'),
      DEFAULT_SAME_PERSON_FLOOR,
    );
  }

  /**
   * Sin límite de intentos: se puede volver a escanear las veces que haga falta.
   *
   * @param sessionKey Sesión del timbre que pide la verificación (solo para el log).
   */
  async verifyPerson(sessionKey: string): Promise<FaceVerificationResult> {
    const threshold = this.comparer.threshold;
    if (!this.comparer.configured) {
      return { status: 'unavailable', threshold };
    }
    this.logger.debug(`Face check requested (${sessionKey})`);

    const references = await this.householdService.listFacePhotos();
    if (references.length === 0) {
      return { status: 'no_reference', threshold };
    }

    const burst = await this.cameraHub.captureBurst(BURST_MS, BURST_FRAMES);
    if (burst.length === 0) {
      return { status: 'no_camera', threshold };
    }
    return this.evaluate(
      references,
      burst.map((frame) => frame.jpeg),
      {
        cameraDeviceId: burst[0].deviceId,
        capturedAt: new Date(burst[0].at).toISOString(),
      },
    );
  }

  /**
   * Confirma que quien usa la app es `personId` antes de una acción sensible
   * (abrir la puerta desde el celular). Los frames vienen de la cámara frontal
   * del teléfono y solo se comparan contra la foto de esa persona, así que la
   * cara de otro miembro de la casa no sirve.
   */
  async verifyAppUser(
    attemptKey: string,
    personId: number,
    frames: Buffer[],
  ): Promise<FaceVerificationResult> {
    const threshold = this.comparer.threshold;
    if (!this.comparer.configured) {
      return { status: 'unavailable', threshold };
    }
    if (frames.length === 0) {
      return { status: 'no_camera', threshold };
    }
    const references = (await this.householdService.listFacePhotos()).filter(
      (reference) => reference.memberId === personId,
    );
    if (references.length === 0) {
      return { status: 'no_reference', threshold };
    }
    this.logger.debug(`App face check requested (${attemptKey})`);
    // Ya inició sesión en la app con su cuenta: basta la cara de frente, sin
    // girar la cabeza. La prueba de vida queda para el timbre (desconocidos).
    return this.evaluate(
      references,
      frames,
      { capturedAt: new Date().toISOString() },
      { liveness: false },
    );
  }

  /** Reglas comunes: una sola cara, frames suficientes, umbral y prueba de vida. */
  private async evaluate(
    references: MemberFacePhoto[],
    jpegs: Buffer[],
    captured: { cameraDeviceId?: number; capturedAt: string },
    options: { liveness: boolean } = { liveness: true },
  ): Promise<FaceVerificationResult> {
    const threshold = this.comparer.threshold;
    let frames: FrameAnalysis[];
    let referencesWithFace: boolean[];
    try {
      const analysis = await this.comparer.analyze(
        references.map((reference) => reference.photo),
        jpegs,
      );
      frames = analysis.frames;
      referencesWithFace = analysis.referencesWithFace;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Face analysis failed: ${message}`);
      return { status: 'unavailable', threshold, ...captured };
    }

    if (frames.some((frame) => countPeople(frame) > 1)) {
      this.logger.warn('More than one face at the door: no automatic access');
      return { status: 'multiple_faces', threshold, ...captured };
    }
    const usable = frames.filter(
      (frame) =>
        countPeople(frame) === 1 &&
        (frame.width === null || frame.width >= MIN_FACE_WIDTH),
    );
    const neededFrames = Math.min(MIN_MATCH_FRAMES, frames.length);
    if (usable.length < neededFrames) {
      return { status: 'no_face', threshold, ...captured };
    }

    // La persona con más frames sobre el umbral (y luego la más parecida).
    let best: {
      index: number;
      strong: number;
      similarity: number;
    } | null = null;
    for (let index = 0; index < references.length; index += 1) {
      if (!referencesWithFace[index]) {
        continue;
      }
      const sims = usable.map((frame) => frame.similarities[index] ?? 0);
      const strong = sims.filter((value) => value >= threshold).length;
      const similarity = Math.max(...sims);
      if (
        !best ||
        strong > best.strong ||
        (strong === best.strong && similarity > best.similarity)
      ) {
        best = { index, strong, similarity };
      }
    }
    if (!best) {
      return { status: 'no_reference', threshold, ...captured };
    }
    const { index, strong } = best;
    const similarity = Math.round(best.similarity * 10) / 10;

    if (strong < neededFrames) {
      this.logger.warn(
        `Face not recognized at the door (best ${similarity}, ${strong}/${usable.length} frames)`,
      );
      return { status: 'no_match', similarity, threshold, ...captured };
    }

    const liveness = options.liveness
      ? this.checkLiveness(usable, index)
      : 'unsupported';
    const person = references[index];
    if (liveness === 'failed') {
      this.logger.warn(
        `Liveness failed for ${person.name}: the face did not turn (photo or screen?)`,
      );
      return {
        status: 'liveness_failed',
        similarity,
        threshold,
        liveness,
        ...captured,
      };
    }

    this.logger.log(
      `Face recognized at the door: ${person.name} (${person.role}, ${similarity}, ${strong} frames, liveness ${liveness})`,
    );
    return {
      status: 'match',
      personName: person.name,
      personId: person.memberId,
      role: person.role,
      similarity,
      threshold,
      liveness,
      ...captured,
    };
  }

  /**
   * Giro de la cabeza solo entre los frames que siguen siendo la persona
   * reconocida: si alguien enseña una foto y luego gira su propia cabeza,
   * esos frames no cuentan.
   */
  private checkLiveness(
    frames: FrameAnalysis[],
    referenceIndex: number,
  ): LivenessResult {
    if (!this.comparer.supportsLiveness) {
      return 'unsupported';
    }
    const yaws = frames
      .filter(
        (frame) =>
          frame.yaw !== null &&
          (frame.similarities[referenceIndex] ?? 0) >= this.samePersonFloor,
      )
      .map((frame) => frame.yaw as number);
    if (yaws.length < 2) {
      return 'failed';
    }
    return Math.max(...yaws) - Math.min(...yaws) >= this.minYawRange
      ? 'passed'
      : 'failed';
  }
}

/** Caras que cuentan como personas en la puerta (ver `COMPANION_FACE_RATIO`). */
function countPeople(frame: FrameAnalysis): number {
  if (frame.width === null || frame.widths.length === 0) {
    return frame.faces;
  }
  const main = frame.width;
  return frame.widths.filter((width) => width >= main * COMPANION_FACE_RATIO)
    .length;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}
