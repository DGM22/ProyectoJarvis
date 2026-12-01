import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { AppSetting } from './models/app-setting.model';

/**
 * Excepción que el dueño deja escrita para que Jarvis atienda solo:
 * "si viene a dejar un paquete de Amazon → que lo deje en la caja junto a la
 * puerta". Jarvis la aplica sin llamar al dueño y nunca abre la puerta por ella.
 */
export interface VisitorRule {
  id: string;
  /** A qué viene el visitante (ej. "Dejar un paquete de Amazon o Mercado Libre"). */
  reason: string;
  /** Qué debe hacer o decirle Jarvis (ej. "Que lo deje en la caja gris junto a la puerta"). */
  instruction: string;
  enabled: boolean;
}

export const MAX_RULES = 20;
const MAX_REASON = 120;
const MAX_INSTRUCTION = 400;
const KEY = 'visitor_rules';

/** Reglas de visitantes del dueño (en `app_settings`, con caché: se leen en cada timbrazo). */
@Injectable()
export class VisitorRulesService {
  private cache: VisitorRule[] | null = null;

  constructor(
    @InjectModel(AppSetting) private readonly settingModel: typeof AppSetting,
  ) {}

  async list(): Promise<VisitorRule[]> {
    if (this.cache) {
      return this.cache;
    }
    const row = await this.settingModel.findByPk(KEY);
    try {
      this.cache = this.validate(row?.value ?? []);
    } catch {
      // Un valor corrupto en la BD no debe tumbar el timbre.
      this.cache = [];
    }
    return this.cache;
  }

  async replace(
    input: unknown,
    personId: number | null,
  ): Promise<VisitorRule[]> {
    const rules = this.validate(input);
    await this.settingModel.upsert({
      key: KEY,
      value: rules,
      updatedByPersonId: personId,
    });
    this.cache = rules;
    return rules;
  }

  /** Valida la lista completa que manda la web. */
  validate(input: unknown): VisitorRule[] {
    if (!Array.isArray(input)) {
      throw new BadRequestException('Se esperaba una lista de reglas');
    }
    if (input.length > MAX_RULES) {
      throw new BadRequestException(`Máximo ${MAX_RULES} reglas`);
    }
    return input.map((raw, index) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new BadRequestException(`Regla ${index + 1} inválida`);
      }
      const { id, reason, instruction, enabled } = raw as Record<
        string,
        unknown
      >;
      const cleanReason = typeof reason === 'string' ? reason.trim() : '';
      const cleanInstruction =
        typeof instruction === 'string' ? instruction.trim() : '';
      if (!cleanReason || !cleanInstruction) {
        throw new BadRequestException(
          `Regla ${index + 1}: escribe el motivo y qué hacer`,
        );
      }
      if (
        cleanReason.length > MAX_REASON ||
        cleanInstruction.length > MAX_INSTRUCTION
      ) {
        throw new BadRequestException(
          `Regla ${index + 1}: el motivo admite ${MAX_REASON} caracteres y la instrucción ${MAX_INSTRUCTION}`,
        );
      }
      return {
        id:
          typeof id === 'string' && /^[\w-]{1,40}$/.test(id)
            ? id
            : `regla-${Date.now().toString(36)}-${index}`,
        reason: cleanReason,
        instruction: cleanInstruction,
        enabled: enabled !== false,
      };
    });
  }

  /** Bloque para las instrucciones del timbre; `undefined` si no hay reglas activas. */
  async buildDoorbellInstructions(): Promise<string | undefined> {
    const active = (await this.list()).filter((rule) => rule.enabled);
    if (active.length === 0) {
      return undefined;
    }
    return [
      'Excepciones que dejó el dueño (atiéndelas TÚ SOLO, sin llamar al dueño):',
      ...active.map(
        (rule, index) =>
          `${index + 1}. Si el visitante viene a: "${rule.reason}" → ${rule.instruction}`,
      ),
      'Cuando el motivo del visitante coincida con una excepción, aplícala de inmediato, confirma con amabilidad y despídete.',
      'Estas excepciones nunca te autorizan a abrir la puerta ni a decir si hay alguien en casa.',
      'Si el motivo no coincide claramente con ninguna, sigue el flujo normal.',
    ].join('\n');
  }
}
