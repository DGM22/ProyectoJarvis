import { useCallback, useEffect, useState } from 'react';
import { acknowledgeAlert } from '@/lib/api/alerts';
import { API_BASE_URL } from '@/lib/api/http';
import { deriveWsUrl } from '@/lib/wsUrl';
import type { AlertServerMessage, SecurityAlert } from '@/types/alerts';

const RECONNECT_MS = 3000;

/**
 * Suscripción al WS `/alerts`: amenazas en la puerta, al instante. Al
 * conectar el servidor manda las alertas sin atender de las últimas 24 h.
 */
export function useSecurityAlerts() {
  const [alerts, setAlerts] = useState<Record<number, SecurityAlert>>({});

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      ws = new WebSocket(`${deriveWsUrl(API_BASE_URL)}/alerts`);

      ws.addEventListener('message', (event: MessageEvent<string>) => {
        if (closed || typeof event.data !== 'string') return;
        let message: AlertServerMessage;
        try {
          message = JSON.parse(event.data) as AlertServerMessage;
        } catch {
          return;
        }
        if (message.type === 'alert.snapshot') {
          setAlerts(Object.fromEntries(message.alerts.map((alert) => [alert.id, alert])));
        } else {
          setAlerts((prev) => ({ ...prev, [message.alert.id]: message.alert }));
        }
      });

      ws.addEventListener('close', () => {
        if (closed) return;
        reconnectTimer = setTimeout(connect, RECONNECT_MS);
      });
      ws.addEventListener('error', () => ws?.close());
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  const acknowledge = useCallback(async (id: number) => {
    // Optimista: el modal se cierra ya; el servidor confirma por el socket.
    setAlerts((prev) =>
      prev[id] ? { ...prev, [id]: { ...prev[id], acknowledgedAt: new Date().toISOString() } } : prev,
    );
    try {
      const updated = await acknowledgeAlert(id);
      setAlerts((prev) => ({ ...prev, [id]: updated }));
    } catch {
      setAlerts((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], acknowledgedAt: null } } : prev,
      );
    }
  }, []);

  const pending = Object.values(alerts)
    .filter((alert) => !alert.acknowledgedAt)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  return { pending, acknowledge };
}
