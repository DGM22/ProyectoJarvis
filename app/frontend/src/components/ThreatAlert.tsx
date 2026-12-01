import { useEffect, useState } from 'react';
import { Camera, CameraOff, Check, Phone, ShieldAlert } from 'lucide-react';
import { CameraLiveView } from '@/components/CameraLiveView';
import { useSecurityAlerts } from '@/hooks/useSecurityAlerts';
import { fetchAlertPhoto } from '@/lib/api/alerts';
import type { SecurityAlert } from '@/types/alerts';

const SIREN_EVERY_MS = 1200;

/** Sirena corta con WebAudio mientras haya una alerta sin atender. */
function useSiren(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return undefined;

    const ctx = new AudioCtor();
    void ctx.resume().catch(() => undefined);

    const wail = () => {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(700, now);
      osc.frequency.linearRampToValueAtTime(1300, now + 0.45);
      osc.frequency.linearRampToValueAtTime(700, now + 0.9);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1);
    };

    wail();
    const id = window.setInterval(wail, SIREN_EVERY_MS);
    return () => {
      window.clearInterval(id);
      void ctx.close().catch(() => undefined);
    };
  }, [active]);
}

function AlertPhoto({ alert }: { alert: SecurityAlert }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!alert.hasPhoto) return undefined;
    let revoked = false;
    let objectUrl: string | null = null;
    fetchAlertPhoto(alert.id)
      .then((next) => {
        if (revoked) {
          URL.revokeObjectURL(next);
          return;
        }
        objectUrl = next;
        setUrl(next);
      })
      .catch(() => setUrl(null));
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [alert.id, alert.hasPhoto]);

  if (!alert.hasPhoto || !url) {
    return (
      <div className="flex h-48 w-full items-center justify-center rounded-xl border border-danger/30 bg-black/40 text-sm text-text-mid">
        {alert.hasPhoto ? 'Cargando foto…' : 'Tomando foto de la cámara…'}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt="Foto de la persona en la puerta al momento de la amenaza"
      className="max-h-[38dvh] w-full rounded-xl border border-danger/40 object-contain bg-black"
    />
  );
}

/**
 * Alerta de amenaza: distinta al anillo del timbre. Pantalla roja encima de
 * todo, con foto del momento, lo que dijo y sirena, hasta que alguien la marca
 * como vista. Vive fuera de las rutas: suena en cualquier página.
 */
export function ThreatAlert() {
  const { pending, acknowledge } = useSecurityAlerts();
  const [showLive, setShowLive] = useState(false);
  const alert = pending[0];

  useSiren(Boolean(alert));

  useEffect(() => {
    setShowLive(false);
  }, [alert?.id]);

  if (!alert) return null;

  const time = new Date(alert.occurredAt).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="threat-alert-title"
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="w-[min(560px,100%)] space-y-4 rounded-2xl border-2 border-danger bg-bg p-5 shadow-[0_0_60px_rgba(239,68,68,.45)]">
        <header className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 animate-pulse items-center justify-center rounded-full bg-danger text-white">
            <ShieldAlert size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[11px] tracking-[.14em] text-danger-soft">
              ALERTA DE SEGURIDAD · {time}
            </p>
            <h2 id="threat-alert-title" className="m-0 text-title text-text-hi">
              {alert.title}
            </h2>
          </div>
          {pending.length > 1 && (
            <span className="rounded-full bg-danger/20 px-2 py-0.5 font-mono text-xs text-danger-soft">
              +{pending.length - 1}
            </span>
          )}
        </header>

        {showLive ? (
          <CameraLiveView compact imageClassName="max-h-[38dvh]" />
        ) : (
          <AlertPhoto alert={alert} />
        )}

        <blockquote className="rounded-xl border-l-4 border-danger bg-danger/[.08] px-4 py-3 text-body text-text-hi">
          “{alert.quote}”
        </blockquote>
        {alert.description && <p className="text-sm text-text-mid">{alert.description}</p>}
        <p className="text-xs text-text-low">
          Jarvis le dijo que no lo dejará entrar y aseguró la puerta.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <a
            href="tel:911"
            className="flex items-center justify-center gap-2 rounded-xl bg-danger px-4 py-3 text-sm font-semibold text-white hover:bg-danger/90"
          >
            <Phone size={18} /> Llamar al 911
          </a>
          <button
            type="button"
            onClick={() => setShowLive((value) => !value)}
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-hi hover:border-danger/60"
          >
            {showLive ? <CameraOff size={18} /> : <Camera size={18} />}
            {showLive ? 'Ver foto' : 'Cámara en vivo'}
          </button>
        </div>
        <button
          type="button"
          onClick={() => void acknowledge(alert.id)}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-danger/40 px-4 py-2.5 text-sm text-danger-soft hover:bg-danger/10"
        >
          <Check size={16} /> Ya la vi
        </button>
      </div>
    </div>
  );
}
