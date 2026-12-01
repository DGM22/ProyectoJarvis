import type { SecurityAlert } from '@/types/alerts';
import { API_BASE_URL, apiFetch, jsonRequest, parseJson } from './http';

export async function listAlerts(limit = 30): Promise<SecurityAlert[]> {
  return parseJson(await apiFetch(`${API_BASE_URL}/alerts?limit=${limit}`));
}

export async function acknowledgeAlert(id: number): Promise<SecurityAlert> {
  return parseJson(await apiFetch(`${API_BASE_URL}/alerts/${id}/ack`, jsonRequest('POST')));
}

/**
 * Foto de la alerta como `blob:` URL (con la cookie de sesión). Quien la pide
 * debe liberarla con `URL.revokeObjectURL`.
 */
export async function fetchAlertPhoto(id: number): Promise<string> {
  const response = await apiFetch(`${API_BASE_URL}/alerts/${id}/photo`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return URL.createObjectURL(await response.blob());
}
