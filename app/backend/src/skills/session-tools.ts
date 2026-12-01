import type { SessionMode } from './skill.interface';

/** Lo único que el visitante puede disparar desde el timbre. */
export const DOORBELL_TOOL_NAMES: readonly string[] = [
  'call_owner',
  'verify_face',
  'report_threat',
  'end_call',
];

/** Lo que alguien de la casa puede pedir desde la app. */
export const OWNER_TOOL_NAMES: readonly string[] = [
  'security_status',
  'security_recent_events',
  'look_at_door',
  'open_door',
  'secure_door',
  'instruct_doorbell',
  'connect_visitor',
  'end_consult',
];

/**
 * Decide si una tool se publica/ejecuta en una sesión de ese modo. Es lista
 * blanca: una tool nueva no le llega al visitante por accidente.
 */
export function isToolAllowedInMode(
  toolName: string,
  mode: SessionMode,
): boolean {
  return mode === 'doorbell'
    ? DOORBELL_TOOL_NAMES.includes(toolName)
    : OWNER_TOOL_NAMES.includes(toolName);
}
