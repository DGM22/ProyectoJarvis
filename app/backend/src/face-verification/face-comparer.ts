import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CompareFacesCommand,
  InvalidParameterException,
  RekognitionClient,
} from '@aws-sdk/client-rekognition';

/** Lo que se vio en un frame de la puerta. */
export interface FrameAnalysis {
  /** Caras detectadas en el frame. */
  faces: number;
  /** Ancho en pixeles de la cara principal (`null` si el proveedor no lo da). */
  width: number | null;
  /** Ancho de todas las caras, de mayor a menor (vacío si el proveedor no lo da). */
  widths: number[];
  /**
   * Giro horizontal de la cara principal (desplazamiento de la nariz en
   * distancias entre ojos): ~0 de frente. `null` si el proveedor no lo mide.
   */
  yaw: number | null;
  /** Similitud (0–100) de la cara principal contra cada referencia, en orden. */
  similarities: Array<number | null>;
}

export interface FaceAnalysis {
  /** Por referencia, en orden: si tiene una cara utilizable. */
  referencesWithFace: boolean[];
  frames: FrameAnalysis[];
}

/**
 * Abstracción del proveedor (servicio local `faceid` o Rekognition) para
 * poder cambiarlo por config y probar la verificación sin red. Solo describe
 * lo que ve; las decisiones las toma FaceVerificationService.
 */
export interface FaceComparer {
  readonly configured: boolean;
  /** Similitud mínima para `match`; cada proveedor mide en su propia escala. */
  readonly threshold: number;
  /** Mide tamaño y giro de la cara: hace posible la prueba de vida. */
  readonly supportsLiveness: boolean;
  analyze(references: Buffer[], frames: Buffer[]): Promise<FaceAnalysis>;
}

export const FACE_COMPARER = Symbol('FACE_COMPARER');

export type FaceProvider = 'local' | 'rekognition';

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Rekognition cobra por llamada: de la ráfaga solo se comparan estos frames. */
const REKOGNITION_MAX_FRAMES = 2;

/**
 * AWS Rekognition `CompareFaces`. Las credenciales salen de la cadena estándar
 * del SDK (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, perfil o rol de IAM);
 * aquí solo se exige la región. No mide el giro: sin prueba de vida.
 */
@Injectable()
export class RekognitionFaceComparer implements FaceComparer {
  private readonly logger = new Logger(RekognitionFaceComparer.name);
  private readonly client: RekognitionClient | null;
  readonly threshold: number;
  readonly supportsLiveness = false;

  constructor(configService: ConfigService) {
    this.threshold = finiteOr(
      configService.get<number>('aws.faceMatchThreshold'),
      90,
    );
    const region = configService.get<string>('aws.region');
    this.client = region ? new RekognitionClient({ region }) : null;
    if (!this.client) {
      this.logger.warn('AWS_REGION is not set: face verification is disabled');
    }
  }

  get configured(): boolean {
    return this.client !== null;
  }

  async analyze(references: Buffer[], frames: Buffer[]): Promise<FaceAnalysis> {
    // Los frames del medio de la ráfaga: el visitante ya está frente a la cámara.
    const start = Math.max(
      0,
      Math.floor((frames.length - REKOGNITION_MAX_FRAMES) / 2),
    );
    const picked = frames.slice(start, start + REKOGNITION_MAX_FRAMES);
    const analyzed: FrameAnalysis[] = [];
    for (const frame of picked) {
      let faces = 0;
      const similarities: Array<number | null> = [];
      for (const reference of references) {
        const result = await this.compare(reference, frame);
        faces = Math.max(faces, result.faces);
        similarities.push(result.similarity);
      }
      analyzed.push({
        faces,
        width: null,
        widths: [],
        yaw: null,
        similarities,
      });
    }
    return {
      referencesWithFace: references.map(() => true),
      frames: analyzed,
    };
  }

  private async compare(
    reference: Buffer,
    candidate: Buffer,
  ): Promise<{ faces: number; similarity: number | null }> {
    if (!this.client) {
      throw new Error('Rekognition is not configured');
    }
    try {
      const output = await this.client.send(
        new CompareFacesCommand({
          SourceImage: { Bytes: reference },
          TargetImage: { Bytes: candidate },
          // Umbral 0 para conocer la similitud aunque no llegue al mínimo;
          // la decisión de coincidencia la toma FaceVerificationService.
          SimilarityThreshold: 0,
          QualityFilter: 'AUTO',
        }),
      );
      const similarities = (output.FaceMatches ?? [])
        .map((match) => match.Similarity)
        .filter((value): value is number => typeof value === 'number');
      const faces = similarities.length + (output.UnmatchedFaces?.length ?? 0);
      return {
        faces,
        similarity:
          faces === 0
            ? null
            : similarities.length > 0
              ? Math.max(...similarities)
              : 0,
      };
    } catch (error) {
      // Rekognition responde InvalidParameter cuando alguna imagen no tiene cara.
      if (error instanceof InvalidParameterException) {
        this.logger.warn(`CompareFaces without usable face: ${error.message}`);
        return { faces: 0, similarity: null };
      }
      throw error;
    }
  }
}

/** Respuesta de `POST /analyze` del servicio `faceid`. */
interface LocalAnalyzeResponse {
  references: Array<{ faceFound: boolean }>;
  frames: Array<{
    faces: number;
    width: number | null;
    widths?: number[];
    yaw: number | null;
    similarities: Array<number | null>;
  }>;
}

/** Cuánto se espera al servicio local antes de darlo por caído. */
const LOCAL_TIMEOUT_MS = 5000;

/**
 * Servicio local `faceid` (OpenCV YuNet + SFace en Docker). La similitud es
 * el coseno de los vectores SFace × 100: no es la escala de Rekognition, por
 * eso tiene su propio umbral (`FACE_LOCAL_THRESHOLD`).
 */
@Injectable()
export class LocalFaceComparer implements FaceComparer {
  private readonly logger = new Logger(LocalFaceComparer.name);
  private readonly url: string;
  private readonly token: string;
  readonly threshold: number;
  readonly supportsLiveness = true;

  constructor(configService: ConfigService) {
    const base =
      configService.get<string>('face.serviceUrl') ?? 'http://localhost:8766';
    this.url = `${base.replace(/\/+$/, '')}/analyze`;
    this.token = configService.get<string>('face.token') ?? '';
    this.threshold = finiteOr(
      configService.get<number>('face.localThreshold'),
      50,
    );
    this.logger.log(
      `Local face service at ${this.url} (threshold ${this.threshold})`,
    );
  }

  get configured(): boolean {
    return true;
  }

  async analyze(references: Buffer[], frames: Buffer[]): Promise<FaceAnalysis> {
    const form = new FormData();
    references.forEach((image, index) =>
      form.append(
        'reference',
        new Blob([new Uint8Array(image)]),
        `ref-${index}.jpg`,
      ),
    );
    frames.forEach((image, index) =>
      form.append(
        'frame',
        new Blob([new Uint8Array(image)]),
        `frame-${index}.jpg`,
      ),
    );

    const response = await fetch(this.url, {
      method: 'POST',
      body: form,
      headers: this.token
        ? { Authorization: `Bearer ${this.token}` }
        : undefined,
      signal: AbortSignal.timeout(LOCAL_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `faceid responded ${response.status}: ${await response.text()}`,
      );
    }
    const body = (await response.json()) as LocalAnalyzeResponse;
    return {
      referencesWithFace: body.references.map((ref) => ref.faceFound === true),
      frames: body.frames.map((frame) => ({
        faces: frame.faces,
        width: frame.width,
        widths: frame.widths ?? [],
        yaw: frame.yaw,
        similarities: frame.similarities,
      })),
    };
  }
}

/** Elige el proveedor según `FACE_PROVIDER` (por defecto el servicio local). */
export function createFaceComparer(configService: ConfigService): FaceComparer {
  const provider = configService.get<FaceProvider>('face.provider');
  return provider === 'rekognition'
    ? new RekognitionFaceComparer(configService)
    : new LocalFaceComparer(configService);
}
