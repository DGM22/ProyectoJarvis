import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ScanFace, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Frames de la ráfaga y separación: ~1 s viendo de frente a la cámara. */
const BURST_FRAMES = 4;
const BURST_GAP_MS = 300;
/** Ancho de cada JPEG: sobra para reconocer una cara a la distancia de un brazo. */
const FRAME_WIDTH = 480;
const JPEG_QUALITY = 0.75;

type Phase =
  | { kind: 'starting' }
  | { kind: 'ready' }
  | { kind: 'capturing'; taken: number }
  | { kind: 'checking' }
  | { kind: 'error'; message: string };

function cameraErrorMessage(err: unknown): string {
  if (err instanceof DOMException && err.name === 'NotAllowedError') {
    return 'Da permiso de cámara a la app para validar tu cara.';
  }
  if (err instanceof DOMException && err.name === 'NotFoundError') {
    return 'No se encontró una cámara en este dispositivo.';
  }
  return 'No se pudo abrir la cámara.';
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Antes de abrir la puerta: la cámara frontal toma unas fotos de frente y
 * `onSubmit` las manda al backend, que las compara con TU foto de referencia
 * (ya iniciaste sesión, así que no hace falta girar la cabeza). Si `onSubmit` falla, su mensaje se muestra y se puede reintentar.
 */
export function FaceCheckDialog({
  onSubmit,
  onClose,
}: {
  onSubmit: (frames: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });

  useEffect(() => {
    let cancelled = false;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('unsupported');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        setPhase({ kind: 'ready' });
      } catch (err) {
        if (!cancelled) setPhase({ kind: 'error', message: cameraErrorMessage(err) });
      }
    })();

    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  const grabFrame = (): string | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return null;
    const scale = Math.min(1, FRAME_WIDTH / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  };

  const start = async () => {
    const frames: string[] = [];
    for (let i = 0; i < BURST_FRAMES; i += 1) {
      setPhase({ kind: 'capturing', taken: i });
      const frame = grabFrame();
      if (frame) frames.push(frame);
      if (i < BURST_FRAMES - 1) await sleep(BURST_GAP_MS);
    }
    if (frames.length < 2) {
      setPhase({ kind: 'error', message: 'No llegó imagen de la cámara. Intenta otra vez.' });
      return;
    }
    setPhase({ kind: 'checking' });
    try {
      await onSubmit(frames);
    } catch (err) {
      setPhase({
        kind: 'error',
        message: err instanceof Error ? err.message : 'No se pudo validar tu cara.',
      });
    }
  };

  const busy = phase.kind === 'capturing' || phase.kind === 'checking';
  const caption =
    phase.kind === 'starting'
      ? 'Abriendo la cámara…'
      : phase.kind === 'ready'
        ? 'Pon tu cara en el círculo y mira de frente a la cámara.'
        : phase.kind === 'capturing'
          ? 'Quédate quieto mirando a la cámara…'
          : phase.kind === 'checking'
            ? 'Validando que eres tú…'
            : phase.message;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="face-check-title"
      className="fixed inset-0 z-[70] flex items-end justify-center bg-bg/85 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="flex max-h-[100dvh] w-full flex-col gap-4 overflow-y-auto rounded-t-2xl border border-ok/60 bg-surface px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-glow-lg sm:max-w-md sm:rounded-2xl sm:p-5">
        <header className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ok/15 text-ok">
            <ScanFace size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="face-check-title" className="text-title text-text-hi">
              ¿Seguro que quieres abrir?
            </h2>
            <p className="mt-0.5 text-sm text-text-mid">
              Valida que eres tú con tu cara antes de abrir la puerta.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={phase.kind === 'checking'}
            aria-label="Cancelar"
            className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-text-low transition-colors hover:bg-raised hover:text-text-hi disabled:opacity-40"
          >
            <X size={20} />
          </button>
        </header>

        <div className="relative mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-full border-4 border-border bg-overlay">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-full w-full -scale-x-100 object-cover"
          />
          {busy && (
            <span className="pointer-events-none absolute inset-0 rounded-full border-4 border-ok animate-breathe" />
          )}
          {phase.kind === 'starting' && (
            <span className="absolute inset-0 flex items-center justify-center text-text-low">
              <Loader2 size={28} className="animate-spin" />
            </span>
          )}
        </div>

        {phase.kind === 'capturing' && (
          <div className="flex justify-center gap-1.5" aria-hidden="true">
            {Array.from({ length: BURST_FRAMES }, (_, i) => (
              <span
                key={i}
                className={cn(
                  'h-1.5 w-6 rounded-full transition-colors',
                  i <= phase.taken ? 'bg-ok' : 'bg-overlay',
                )}
              />
            ))}
          </div>
        )}

        <p
          role={phase.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'min-h-10 text-center text-sm',
            phase.kind === 'error' ? 'text-danger-soft' : 'text-text-mid',
          )}
        >
          {caption}
        </p>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={phase.kind === 'checking'}
            className="min-h-12 rounded-2xl border border-border bg-overlay px-3 text-base font-medium text-text-mid transition-colors hover:text-text-hi disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void start()}
            disabled={phase.kind === 'starting' || busy || videoRef.current?.srcObject == null}
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-ok bg-ok px-3 text-base font-semibold text-bg transition-colors hover:bg-ok/90 disabled:opacity-50"
          >
            {phase.kind === 'checking' ? <Loader2 size={18} className="animate-spin" /> : null}
            {phase.kind === 'error' ? 'Reintentar' : 'Validar y abrir'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
