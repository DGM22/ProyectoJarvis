import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BellRing, Bot, ChevronDown, Hand, Mic, MicOff, Phone, PhoneOff, X } from 'lucide-react';
import { CameraLiveView } from '@/components/CameraLiveView';
import { JarvisGraphOrb, type OrbState } from '@/components/JarvisGraphOrb';
import { OpenDoorButton } from '@/components/OpenDoorButton';
import { useCameraStream, type CameraStream } from '@/hooks/useCameraStream';
import { useConsult } from '@/hooks/useConsult';
import { IntercomStage, RoundButton } from '@/components/IntercomUi';
import { useIntercom, type IntercomControls } from '@/hooks/useIntercom';
import { useRingtone } from '@/hooks/useRingtone';
import { useVoiceSession } from '@/providers/VoiceSessionProvider';
import { isConsultActive, type ConsultSnapshot, type ConsultStatus } from '@/types/consult';
import type { VoiceChatStatus } from '@/types/realtime';

const ENDED_COPY: Partial<Record<ConsultStatus, string>> = {
  missed: 'No contestaste: el timbre tomó recado.',
  declined: 'Rechazaste la llamada: el timbre tomó recado.',
  closed: 'Consulta terminada.',
  visitor_left: 'El visitante se fue.',
};

/** Ruta de la llamada a pantalla completa (fuera de ella se ve la burbuja). */
export const CALL_PATH = '/call';

/** Respeta el notch y la barra de inicio del celular (requiere viewport-fit=cover). */
const SAFE_AREA =
  'pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]';

function useSecondsLeft(expiresAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!expiresAt) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
}

/** Pantalla completa: sin scroll de la página de fondo en el celular. */
function useLockBodyScroll(locked: boolean): void {
  useEffect(() => {
    if (!locked) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [locked]);
}

/** Segundos desde `since` (ISO), refrescados cada segundo. */
function useElapsedSince(since: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [since]);
  if (!since) return 0;
  return Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
}

function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function toOrbState(status: VoiceChatStatus, muted: boolean): OrbState {
  if (muted) return 'ready';
  switch (status) {
    case 'requesting_token':
    case 'connecting':
      return 'connecting';
    case 'listening':
      return 'listening';
    case 'speaking':
      return 'speaking';
    case 'connected':
      return 'ready';
    default:
      return 'idle';
  }
}

function notifyRing(consult: ConsultSnapshot): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted' || !document.hidden) return;
  new Notification('Están tocando el timbre', {
    body: consult.visitorSummary,
    tag: `consult-${consult.id}`,
  });
}

function requestNotificationPermission(): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => undefined);
  }
}

function TranscriptTail({ consult, lines }: { consult: ConsultSnapshot; lines: number }) {
  const tail = consult.transcript.slice(-lines);
  if (tail.length === 0) return null;
  return (
    <ul className="w-full space-y-1 rounded-xl border border-border bg-overlay px-3 py-2 text-left text-xs">
      {tail.map((line, index) => (
        <li key={`${line.at}-${index}`} className="text-text-mid">
          <span
            className={
              line.role === 'visitor' ? 'font-medium text-text-hi' : 'font-medium text-accent-400'
            }
          >
            {line.role === 'visitor' ? 'Visitante' : 'Timbre'}:
          </span>{' '}
          {line.text}
        </li>
      ))}
    </ul>
  );
}

function RingingModal({
  consult,
  camera,
  onAnswer,
  onDecline,
}: {
  consult: ConsultSnapshot;
  camera: CameraStream;
  onAnswer: () => void;
  onDecline: () => void;
}) {
  const secondsLeft = useSecondsLeft(consult.ringExpiresAt);
  useLockBodyScroll(true);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-bg/80 backdrop-blur-sm sm:items-center sm:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="doorbell-ring-title"
    >
      {/* Celular: hoja desde abajo; escritorio: tarjeta centrada. */}
      <div
        className={`flex max-h-[100dvh] w-full flex-col gap-4 overflow-y-auto rounded-t-2xl border border-accent-600 bg-surface px-4 shadow-glow-lg sm:max-w-lg sm:rounded-2xl sm:p-5 ${SAFE_AREA}`}
      >
        <header className="flex items-start gap-3">
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-wash text-accent-400">
            <span className="absolute inset-0 rounded-full border border-accent-400 animate-ring" />
            <BellRing size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="doorbell-ring-title" className="text-title text-text-hi">
              Están tocando el timbre
            </h2>
            <p className="mt-1 text-sm text-text-mid">{consult.visitorSummary}</p>
          </div>
          {secondsLeft !== null && (
            <span className="font-mono text-mono text-text-low">{secondsLeft}s</span>
          )}
        </header>

        <CameraLiveView compact stream={camera} imageClassName="max-h-[40dvh]" />
        <TranscriptTail consult={consult} lines={3} />

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onDecline}
            className="flex items-center justify-center gap-2 rounded-2xl border border-danger/60 bg-danger/10 px-4 py-4 text-base font-medium text-danger-soft transition-colors hover:bg-danger/20"
          >
            <PhoneOff size={18} />
            Rechazar
          </button>
          <button
            type="button"
            onClick={onAnswer}
            className="flex items-center justify-center gap-2 rounded-2xl border border-ok/60 bg-ok/15 px-4 py-4 text-base font-medium text-ok transition-colors hover:bg-ok/25"
          >
            <Phone size={18} />
            Contestar
          </button>
        </div>
        <OpenDoorButton consultId={consult.id} />
        <p className="text-center text-xs text-text-low">
          Al contestar ves la cámara y Jarvis te cuenta quién es. Puedes hablar tú directo cuando
          quieras.
        </p>
      </div>
    </div>
  );
}

/** Centro de la pantalla mientras hablas con Jarvis: orbe animado y qué pasa. */
function JarvisStage({
  consult,
  status,
  muted,
  callActive,
  latencyMs,
  error,
  onCallJarvis,
}: {
  consult: ConsultSnapshot;
  status: VoiceChatStatus;
  muted: boolean;
  callActive: boolean;
  /** Fin de tu voz → Jarvis empieza a responder (medido en el navegador). */
  latencyMs: number | null;
  /** Error al conectar con Jarvis (red, micrófono…): se muestra con reintento. */
  error: string | null;
  onCallJarvis: () => void;
}) {
  const caption = !callActive
    ? error
      ? 'No se pudo conectar con Jarvis'
      : 'Jarvis no está en la llamada'
    : muted
      ? 'Tu micrófono para Jarvis está silenciado'
      : status === 'speaking'
        ? 'Jarvis te está contando quién es'
        : status === 'listening'
          ? 'Jarvis te escucha: dile qué responder o «pásamelo»'
          : 'Conectando con Jarvis…';

  return (
    <>
      <JarvisGraphOrb state={callActive ? toOrbState(status, muted) : 'idle'} size={112} />
      <p className="text-sm font-medium text-text-hi">{caption}</p>
      {callActive && latencyMs !== null && (
        <p className="font-mono text-[11px] text-text-low">
          Jarvis respondió en {(latencyMs / 1000).toFixed(1)} s
        </p>
      )}
      {!callActive && error && <p className="max-w-xs text-xs text-danger-soft">{error}</p>}
      {!callActive && isConsultActive(consult) && (
        <button
          type="button"
          onClick={onCallJarvis}
          className="flex items-center gap-2 rounded-xl border border-accent-400 bg-accent-wash px-4 py-2 text-sm font-medium text-accent-400"
        >
          <Bot size={16} />
          {error ? 'Reintentar con Jarvis' : 'Hablar con Jarvis'}
        </button>
      )}
      <p className="text-xs text-text-mid">{consult.visitorSummary}</p>
      <TranscriptTail consult={consult} lines={2} />
    </>
  );
}

/**
 * Pantalla de la llamada del timbre (pensada para celular): cámara en vivo
 * arriba, Jarvis o el interfón en medio, controles al alcance del pulgar.
 */
function DoorbellCallScreen({
  consult,
  camera,
  intercom,
  intercomActive,
  onTalkDirect,
  onHangUp,
  onMinimize,
}: {
  consult: ConsultSnapshot;
  camera: CameraStream;
  intercom: IntercomControls;
  /** Esta pestaña lleva el interfón de la consulta. */
  intercomActive: boolean;
  onTalkDirect: () => void;
  onHangUp: () => void;
  /** Sale a la app sin colgar: la llamada sigue en la burbuja. */
  onMinimize: () => void;
}) {
  const voice = useVoiceSession();
  const ended = !isConsultActive(consult);
  const live = intercom.status === 'on';
  const elapsed = useElapsedSince(consult.answeredAt ?? consult.createdAt);
  useLockBodyScroll(true);

  const statusText = ended
    ? (ENDED_COPY[consult.status] ?? 'Consulta terminada')
    : intercomActive
      ? live
        ? 'Hablando tú'
        : 'Conectando con el visitante…'
      : 'Jarvis en la llamada';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Llamada del timbre"
      className={`fixed inset-0 z-[55] flex flex-col bg-bg bg-glow-top ${SAFE_AREA}`}
    >
      <div className="mx-auto flex h-full w-full max-w-lg flex-col gap-3 px-4 md:max-w-2xl md:gap-4">
        <header className="flex items-center gap-2">
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Minimizar llamada (sigue activa)"
            title="Minimizar: la llamada sigue"
            className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-mid transition-colors hover:bg-raised hover:text-text-hi"
          >
            <ChevronDown size={24} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[.18em] text-text-low">
              <BellRing size={12} />
              Timbre · {formatElapsed(elapsed)}
            </p>
            <p className="truncate text-sm font-semibold text-text-hi">{statusText}</p>
          </div>
          {!ended &&
            (intercomActive ? (
              <button
                type="button"
                onClick={() => intercom.stop('ai')}
                className="flex shrink-0 items-center gap-1.5 rounded-xl border border-accent-400 bg-accent-wash px-3 py-2.5 text-sm font-medium text-accent-400"
              >
                <Bot size={16} />
                Regresar a Jarvis
              </button>
            ) : (
              <button
                type="button"
                onClick={onTalkDirect}
                className="flex shrink-0 items-center gap-1.5 rounded-xl border border-ok/60 bg-ok/15 px-4 py-2.5 text-sm font-semibold text-ok"
              >
                <Mic size={16} />
                Hablar yo
              </button>
            ))}
        </header>

        <CameraLiveView
          compact
          stream={camera}
          className="shrink-0"
          imageClassName="max-h-[38dvh] md:max-h-[48dvh]"
        />

        <section className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto text-center">
          {intercomActive && !ended ? (
            <IntercomStage intercom={intercom} />
          ) : (
            <JarvisStage
              consult={consult}
              status={voice.status}
              muted={voice.muted}
              callActive={voice.isActive}
              latencyMs={voice.latencyMs}
              error={voice.error}
              onCallJarvis={() => voice.startSecurityCall(consult.id)}
            />
          )}
        </section>

        {intercomActive && intercom.pushToTalk && live && (
          <button
            type="button"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              intercom.setTalkPressed(true);
            }}
            onPointerUp={() => intercom.setTalkPressed(false)}
            onPointerCancel={() => intercom.setTalkPressed(false)}
            onContextMenu={(event) => event.preventDefault()}
            className="flex w-full touch-none select-none items-center justify-center gap-2 rounded-2xl border border-accent-400 bg-accent-wash px-4 py-5 text-base font-semibold text-accent-400 active:bg-accent-400 active:text-bg"
          >
            <Mic size={20} />
            Mantén para hablar
          </button>
        )}

        <footer className="flex items-end justify-center gap-5 pb-1 sm:gap-8">
          {intercomActive && !ended ? (
            <RoundButton
              label={intercom.muted ? 'Activar mic' : 'Silenciar'}
              active={intercom.muted}
              onClick={() => intercom.setMuted(!intercom.muted)}
            >
              {intercom.muted ? <MicOff size={22} /> : <Mic size={22} />}
            </RoundButton>
          ) : (
            <RoundButton
              label={voice.muted ? 'Activar mic' : 'Silenciar'}
              active={voice.muted}
              onClick={voice.toggleMute}
            >
              {voice.muted ? <MicOff size={22} /> : <Mic size={22} />}
            </RoundButton>
          )}
          <RoundButton label="Colgar" tone="danger" onClick={onHangUp}>
            <PhoneOff size={26} />
          </RoundButton>
          {intercomActive && !ended ? (
            <RoundButton
              label="Mantener"
              active={intercom.pushToTalk}
              onClick={() => intercom.setPushToTalk(!intercom.pushToTalk)}
            >
              <Hand size={22} />
            </RoundButton>
          ) : null}
          {!ended && <OpenDoorButton variant="round" consultId={consult.id} />}
        </footer>
      </div>
    </div>
  );
}

/**
 * Llamada minimizada: burbuja arriba a la derecha en todas las páginas. Tocarla
 * regresa a la pantalla completa; la llamada nunca se cuelga por navegar.
 */
function CallPill({
  consult,
  intercomActive,
  onExpand,
}: {
  consult: ConsultSnapshot;
  intercomActive: boolean;
  onExpand: () => void;
}) {
  const voice = useVoiceSession();
  const elapsed = useElapsedSince(consult.answeredAt ?? consult.createdAt);
  const ended = !isConsultActive(consult);
  const who = ended
    ? 'Terminó'
    : intercomActive
      ? 'Hablando tú'
      : voice.status === 'speaking'
        ? 'Jarvis habla'
        : 'Jarvis';

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={`Regresar a la llamada del timbre (${who}, ${formatElapsed(elapsed)})`}
      className="fixed right-14 top-[calc(env(safe-area-inset-top)+0.5rem)] z-50 flex h-10 items-center gap-2 rounded-full border border-ok/60 bg-surface/95 pl-1 pr-3 shadow-glow backdrop-blur transition-colors hover:border-ok md:right-5 md:top-4 md:h-auto md:gap-2.5 md:py-1.5 md:pl-1.5 md:pr-4"
    >
      <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-ok text-bg md:h-9 md:w-9">
        {!ended && <span className="absolute inset-0 rounded-full border border-ok animate-ring" />}
        <Phone size={15} />
      </span>
      {/* Celular: cabe en la cabecera (solo el tiempo). Escritorio: con estado. */}
      <span className="font-mono text-xs font-semibold text-text-hi md:hidden">
        {formatElapsed(elapsed)}
      </span>
      <span className="hidden flex-col items-start leading-tight md:flex">
        <span className="text-xs font-semibold text-text-hi">
          Timbre · {formatElapsed(elapsed)}
        </span>
        <span className="text-[11px] text-text-mid">{who} · toca para volver</span>
      </span>
    </button>
  );
}

function EndedToast({ consult, onDismiss }: { consult: ConsultSnapshot; onDismiss: () => void }) {
  return (
    <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex items-start gap-3 rounded-2xl border border-border bg-surface p-4 shadow-glow sm:inset-x-auto sm:right-4 sm:w-[360px] md:bottom-4">
      <BellRing size={16} className="mt-0.5 shrink-0 text-text-low" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text-hi">
          {ENDED_COPY[consult.status] ?? 'Consulta terminada.'}
        </p>
        <p className="mt-1 text-xs text-text-mid">{consult.visitorSummary}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Cerrar aviso"
        className="rounded-lg p-1 text-text-low hover:bg-raised hover:text-text-hi"
      >
        <X size={14} />
      </button>
    </div>
  );
}

/**
 * Llamada entrante del timbre: suena en todas las pestañas conectadas a `/consult`;
 * al contestar abre una sesión Realtime en modo `security` ligada a la consulta y
 * se queda en la pantalla de llamada (cámara + Jarvis), nunca en el chat.
 */
export function IncomingDoorbellCall() {
  const { consults, accept, decline, close, requestIntercom } = useConsult();
  const {
    isActive,
    callMode,
    consultId: callConsultId,
    startSecurityCall,
    stop,
    setOnHold,
  } = useVoiceSession();
  /** Consulta donde esta pestaña presionó "Hablar yo". */
  const [requestedHere, setRequestedHere] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const notifiedRef = useRef<Set<string>>(new Set());

  const ordered = useMemo(
    () => Object.values(consults).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [consults],
  );

  const ringing = ordered.find((consult) => consult.status === 'ringing') ?? null;
  const ownCall =
    callMode === 'security' && callConsultId ? (consults[callConsultId] ?? null) : null;
  // Interfón pedido por voz desde una llamada normal con Jarvis (wake word).
  const assistantIntercom =
    isActive && callMode !== 'security'
      ? (ordered.find((consult) => isConsultActive(consult) && consult.intercom !== 'off') ?? null)
      : null;
  // Tras recargar la página la sesión de voz se pierde, pero la consulta sigue
  // contestada en el servidor: se vuelve a mostrar para retomar la llamada.
  const resumableConsult =
    ordered.find((consult) => consult.status === 'answered' && !dismissed.has(consult.id)) ?? null;
  const requestedConsult: ConsultSnapshot | null = requestedHere
    ? (consults[requestedHere] ?? null)
    : null;
  const panelConsult = ownCall ?? assistantIntercom ?? requestedConsult ?? resumableConsult;
  // Solo la pestaña que lleva la llamada abre el interfón (no todas las abiertas).
  const intercomEnabled =
    panelConsult !== null && isConsultActive(panelConsult) && panelConsult.intercom !== 'off';
  const showOwnPanel =
    panelConsult !== null && (isActive || panelConsult.status === 'answered' || intercomEnabled);
  const endedToast =
    ordered.find(
      (consult) =>
        (consult.status === 'missed' || consult.status === 'visitor_left') &&
        consult.id !== callConsultId &&
        !dismissed.has(consult.id),
    ) ?? null;

  // Un solo socket de video para toda la llamada: sonando → contestada → en
  // curso usan el mismo stream, sin reconectar ni parpadear.
  const camera = useCameraStream(ringing !== null || showOwnPanel);
  const intercom = useIntercom(
    panelConsult ? { kind: 'consult', id: panelConsult.id } : null,
    intercomEnabled,
  );

  // Mientras hablas directo, Jarvis queda en espera (ni te oye ni se oye).
  useEffect(() => {
    setOnHold(intercomEnabled);
  }, [intercomEnabled, setOnHold]);
  useEffect(() => () => setOnHold(false), [setOnHold]);

  useEffect(() => {
    if (requestedHere && consults[requestedHere] && !isConsultActive(consults[requestedHere])) {
      setRequestedHere(null);
    }
  }, [consults, requestedHere]);

  useRingtone(ringing !== null);

  useEffect(() => {
    if (!ringing || notifiedRef.current.has(ringing.id)) return;
    notifiedRef.current.add(ringing.id);
    notifyRing(ringing);
  }, [ringing]);

  const dismiss = (id: string) => setDismissed((previous) => new Set(previous).add(id));

  const navigate = useNavigate();
  const location = useLocation();
  const onCallRoute = location.pathname === CALL_PATH;

  const openCallView = () => {
    if (!onCallRoute) navigate(CALL_PATH);
  };
  /** Sale de la vista completa sin colgar (regresa a donde estabas). */
  const leaveCallView = () => {
    if (!onCallRoute) return;
    if (location.key !== 'default') {
      navigate(-1);
    } else {
      navigate('/', { replace: true });
    }
  };

  // La primera vez que aparece una llamada (contestaste, pediste el interfón o
  // recargaste con una consulta en curso) se abre a pantalla completa.
  const panelId = showOwnPanel && panelConsult ? panelConsult.id : null;
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    if (panelId && openedRef.current !== panelId) {
      openedRef.current = panelId;
      if (location.pathname !== CALL_PATH) navigate(CALL_PATH);
    }
  }, [panelId, location.pathname, navigate]);

  // Sin llamada no hay nada que ver en /call.
  useEffect(() => {
    if (onCallRoute && !panelId && !ringing) {
      navigate('/', { replace: true });
    }
  }, [onCallRoute, panelId, ringing, navigate]);

  if (ringing) {
    return (
      <RingingModal
        consult={ringing}
        camera={camera}
        onAnswer={() => {
          requestNotificationPermission();
          accept(ringing.id);
          startSecurityCall(ringing.id);
        }}
        onDecline={() => {
          requestNotificationPermission();
          decline(ringing.id);
          dismiss(ringing.id);
        }}
      />
    );
  }

  if (showOwnPanel && panelConsult) {
    if (!onCallRoute) {
      return (
        <CallPill consult={panelConsult} intercomActive={intercomEnabled} onExpand={openCallView} />
      );
    }
    return (
      <DoorbellCallScreen
        consult={panelConsult}
        camera={camera}
        intercom={intercom}
        intercomActive={intercomEnabled}
        onMinimize={leaveCallView}
        onTalkDirect={() => {
          setRequestedHere(panelConsult.id);
          requestIntercom(panelConsult.id);
        }}
        onHangUp={() => {
          if (intercomEnabled) {
            // El servidor cierra la consulta y el timbre se despide.
            intercom.stop('close');
          } else if (isConsultActive(panelConsult)) {
            close(panelConsult.id);
          }
          setRequestedHere(null);
          dismiss(panelConsult.id);
          stop();
          leaveCallView();
        }}
      />
    );
  }

  if (endedToast) {
    return <EndedToast consult={endedToast} onDismiss={() => dismiss(endedToast.id)} />;
  }

  return null;
}
