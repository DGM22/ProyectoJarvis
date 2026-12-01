/** Declaración de herramienta en el formato que espera OpenAI Realtime. */
export interface RealtimeFunctionTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Cara del agente de seguridad en la sesión de voz: `doorbell` (visitante en
 * el timbre), `assistant` (alguien de la casa en la app, conversación libre)
 * o `security` (alguien de la casa atendiendo una consulta del timbre).
 */
export type SessionMode = 'assistant' | 'doorbell' | 'security';

/** Quién pidió la herramienta; permite a las skills actuar sobre su propia sesión. */
export interface ToolExecutionContext {
  channel: 'device' | 'web';
  /** Clave del puente ESP32 o `callId` de WebRTC. */
  sessionKey: string;
  mode: SessionMode;
  /** Consulta del timbre asociada a una llamada web en modo `security`. */
  consultId?: string;
}

/**
 * Contrato de una capacidad de seguridad que Jarvis puede ejecutar por voz.
 *
 * Cada skill agrupa las herramientas de un dominio (reconocimiento facial,
 * puerta, llamadas del timbre, estado e historial) y las resuelve por nombre.
 */
export interface Skill {
  readonly name: string;
  getTools(): RealtimeFunctionTool[];
  supports(toolName: string): boolean;
  execute(
    toolName: string,
    args: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<unknown>;
}

/** Token de inyección para el arreglo de skills registradas. */
export const SKILLS = Symbol('SKILLS');
