import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CameraHubService } from '../devices/camera-hub.service';

const VISION_TIMEOUT_MS = 15_000;

const DESCRIBE_PROMPT = [
  'Eres la cámara de seguridad de la puerta de una casa.',
  'Describe en español, en 2 o 3 frases cortas, lo que se ve AHORA en la foto:',
  'si hay alguien en la puerta, cuántas personas, cómo se ven (ropa, uniforme de paquetería, casco, etc.),',
  'si traen algo en las manos (paquete, comida, herramienta, algo que parezca un arma) y qué parecen estar haciendo.',
  'Si no hay nadie, dilo. Si la imagen está oscura o borrosa, dilo. No inventes lo que no se ve.',
].join(' ');

export interface DoorLook {
  /** `false` si no hay cámara en línea o no llegó foto. */
  cameraOnline: boolean;
  /** Descripción de la escena, o `null` si no se pudo analizar. */
  description: string | null;
  capturedAt: string | null;
  error?: string;
}

/**
 * "¿Hay alguien en el timbre?": toma una foto de la cámara de la puerta y la
 * describe con un modelo de visión de OpenAI (Responses API).
 */
@Injectable()
export class DoorVisionService {
  private readonly logger = new Logger(DoorVisionService.name);

  constructor(
    private readonly cameraHub: CameraHubService,
    private readonly configService: ConfigService,
  ) {}

  async look(question?: string): Promise<DoorLook> {
    const frame = await this.cameraHub.captureFrame();
    if (!frame) {
      return {
        cameraOnline: false,
        description: null,
        capturedAt: null,
        error: 'La cámara de la puerta no está en línea.',
      };
    }
    const capturedAt = new Date(frame.at).toISOString();

    try {
      const description = await this.describe(frame.jpeg, question);
      return { cameraOnline: true, description, capturedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`No se pudo analizar la foto de la puerta: ${message}`);
      return {
        cameraOnline: true,
        description: null,
        capturedAt,
        error: 'Se tomó la foto pero no se pudo analizar.',
      };
    }
  }

  private async describe(jpeg: Buffer, question?: string): Promise<string> {
    const apiKey = this.configService.get<string>('openai.apiKey');
    const model = this.configService.get<string>('openai.visionModel');
    if (!apiKey || !model) {
      throw new Error('OPENAI_API_KEY / OPENAI_VISION_MODEL no configurados');
    }

    const prompt = question?.trim()
      ? `${DESCRIBE_PROMPT} Además responde esta pregunta de la persona de la casa: "${question.trim()}"`
      : DESCRIBE_PROMPT;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          max_output_tokens: 300,
          input: [
            {
              role: 'user',
              content: [
                { type: 'input_text', text: prompt },
                {
                  type: 'input_image',
                  image_url: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
                },
              ],
            },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(
          `OpenAI ${response.status}: ${(await response.text()).slice(0, 200)}`,
        );
      }
      const text = extractOutputText(await response.json());
      if (!text) {
        throw new Error('OpenAI no devolvió texto');
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Junta el texto de `output[].content[]` de una respuesta de la Responses API. */
export function extractOutputText(body: unknown): string {
  if (typeof body !== 'object' || body === null) {
    return '';
  }
  const record = body as Record<string, unknown>;
  if (typeof record.output_text === 'string' && record.output_text.trim()) {
    return record.output_text.trim();
  }
  const parts: string[] = [];
  for (const item of Array.isArray(record.output) ? record.output : []) {
    const content = (item as Record<string, unknown>)?.content;
    for (const piece of Array.isArray(content) ? content : []) {
      const entry = piece as Record<string, unknown>;
      if (entry?.type === 'output_text' && typeof entry.text === 'string') {
        parts.push(entry.text);
      }
    }
  }
  return parts.join('\n').trim();
}
