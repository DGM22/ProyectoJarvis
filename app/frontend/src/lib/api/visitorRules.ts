import { API_BASE_URL, apiFetch, jsonRequest, parseJson } from './http';

/** Excepción del dueño: a qué viene el visitante → qué hace Jarvis solo. */
export interface VisitorRule {
  id: string;
  reason: string;
  instruction: string;
  enabled: boolean;
}

export const MAX_RULES = 20;
export const MAX_REASON = 120;
export const MAX_INSTRUCTION = 400;

export async function getVisitorRules(): Promise<VisitorRule[]> {
  return parseJson(await apiFetch(`${API_BASE_URL}/settings/visitor-rules`));
}

/** Guarda la lista completa. */
export async function saveVisitorRules(rules: VisitorRule[]): Promise<VisitorRule[]> {
  return parseJson(
    await apiFetch(`${API_BASE_URL}/settings/visitor-rules`, jsonRequest('PUT', rules)),
  );
}
