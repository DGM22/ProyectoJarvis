/**
 * Detección rápida de amenazas en lo que dice el visitante (transcripción).
 *
 * Es el respaldo del lado del servidor: Jarvis normalmente llama
 * `report_threat` en cuanto oye una amenaza, pero si el modelo no lo hace la
 * alerta igual se dispara con estas palabras. Prefiere avisar de más: una
 * falsa alarma cuesta un vistazo; una amenaza perdida cuesta mucho más.
 */

export type ThreatKind = 'weapon' | 'violence' | 'break_in' | 'other';

export interface ThreatMatch {
  kind: ThreatKind;
  /** Frase que disparó la detección, tal como se oyó. */
  match: string;
}

/** Minúsculas y sin acentos, para que "balacear" y "BALACEÁR" coincidan. */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const RULES: Array<{ kind: ThreatKind; pattern: RegExp }> = [
  {
    kind: 'weapon',
    pattern:
      /\b(balace\w*|bala(s|zo|zos)|dispar(ar|o|e|en|ando|are|arte|arles)\w*|plomazo\w*|pistola\w*|arma(s|do)?|rifle\w*|cuerno de chivo|cuete\w*|fusca\w*|cuchill\w*|navaj\w*|machete\w*|bomba\w*|granada\w*)\b/,
  },
  {
    kind: 'violence',
    pattern:
      /\b(matar\w*|mato a|te mato|los mato|asesin\w*|apunal\w*|secuestr\w*|te voy a (pegar|golpear|romper|partir|madrear|quemar|matar)\w*|(romper|partir) la madre|madrear\w*|quemar la casa|incendi\w*|explot\w*)\b/,
  },
  {
    kind: 'break_in',
    pattern:
      /\b((tumbar|romper|patear|forzar|tirar) (la|esta|tu) puerta|me voy a meter|meterme a la fuerza|entrar a la fuerza|a la fuerza|asalt\w*|vengo a robar|voy a robar|robar(les|te)?)\b/,
  },
];

/** @returns la primera amenaza encontrada, o `null` si no hay. */
export function detectThreat(text: string): ThreatMatch | null {
  const normalized = normalizeSpeech(text);
  for (const rule of RULES) {
    const found = rule.pattern.exec(normalized);
    if (found) {
      return { kind: rule.kind, match: found[0] };
    }
  }
  return null;
}

/** Texto corto en español para la tarjeta de alerta. */
export const THREAT_KIND_LABEL: Record<ThreatKind, string> = {
  weapon: 'Amenaza con arma',
  violence: 'Amenaza de violencia',
  break_in: 'Intento de entrar a la fuerza',
  other: 'Comportamiento amenazante',
};

export const THREAT_KINDS: readonly ThreatKind[] = [
  'weapon',
  'violence',
  'break_in',
  'other',
];
