export type ThreatKind = 'weapon' | 'violence' | 'break_in' | 'other';

/** Alerta de amenaza en la puerta (espejo de `SecurityAlertView` del backend). */
export interface SecurityAlert {
  id: number;
  kind: ThreatKind;
  title: string;
  quote: string;
  description: string | null;
  source: 'jarvis' | 'keyword';
  hasPhoto: boolean;
  occurredAt: string;
  acknowledgedAt: string | null;
}

export type AlertServerMessage =
  | { type: 'alert.snapshot'; alerts: SecurityAlert[] }
  | { type: 'alert.new'; alert: SecurityAlert }
  | { type: 'alert.update'; alert: SecurityAlert };
