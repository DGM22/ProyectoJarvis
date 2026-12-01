import { useEffect, useRef, useState } from 'react';
import { DoorOpen, Loader2, LockOpen } from 'lucide-react';
import { FaceCheckDialog } from '@/components/FaceCheckDialog';
import { openDoor } from '@/lib/api/devices';
import { cn } from '@/lib/utils';

type Phase =
  | { kind: 'idle' }
  /** Ventana de validación facial abierta. */
  | { kind: 'confirm' }
  | { kind: 'opened'; seconds: number };

/**
 * Abrir la puerta pide confirmar con tu cara (cámara frontal contra tu foto de
 * referencia): no basta con tener el celular desbloqueado en la mano.
 */
export function OpenDoorButton({
  deviceId,
  consultId,
  disabled = false,
  variant = 'block',
  className,
}: {
  deviceId?: number | null;
  consultId?: string;
  disabled?: boolean;
  /** `block`: botón ancho; `round`: botón redondo de la barra de la llamada. */
  variant?: 'block' | 'round';
  className?: string;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const timer = useRef<number | null>(null);

  const resetLater = (ms: number) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPhase({ kind: 'idle' }), ms);
  };
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const onClick = () => {
    if (phase.kind === 'confirm') return;
    if (timer.current) window.clearTimeout(timer.current);
    setPhase({ kind: 'confirm' });
  };

  /** La ventana muestra el error y deja reintentar si esto lanza. */
  const submit = async (faceFrames: string[]) => {
    const result = await openDoor({ deviceId: deviceId ?? undefined, consultId, faceFrames });
    setPhase({ kind: 'opened', seconds: result.secondsOpen });
    resetLater(Math.max(3000, result.secondsOpen * 1000));
  };

  const dialog =
    phase.kind === 'confirm' ? (
      <FaceCheckDialog onSubmit={submit} onClose={() => setPhase({ kind: 'idle' })} />
    ) : null;

  const label =
    phase.kind === 'confirm'
      ? 'Validando…'
      : phase.kind === 'opened'
        ? `Abierta ${phase.seconds} s`
        : 'Abrir puerta';
  const icon =
    phase.kind === 'confirm' ? (
      <Loader2 size={variant === 'round' ? 22 : 18} className="animate-spin" />
    ) : phase.kind === 'opened' ? (
      <LockOpen size={variant === 'round' ? 22 : 18} />
    ) : (
      <DoorOpen size={variant === 'round' ? 22 : 18} />
    );
  const hot = phase.kind === 'opened';

  if (variant === 'round') {
    return (
      <div className={cn('flex w-16 flex-col items-center gap-1.5', className)}>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className={cn(
            'flex h-14 w-14 items-center justify-center rounded-full border transition-colors disabled:opacity-50',
            hot
              ? 'border-ok bg-ok text-bg'
              : 'border-ok/60 bg-ok/15 text-ok hover:bg-ok/25',
          )}
        >
          {icon}
        </button>
        <span
          className={cn(
            'whitespace-nowrap text-center text-[11px]',
            hot ? 'text-ok' : 'text-text-low',
          )}
        >
          {phase.kind === 'opened' ? 'Abierta' : 'Abrir'}
        </span>
        {dialog}
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          'flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
          hot
            ? 'border-ok bg-ok text-bg'
            : 'border-ok/60 bg-ok/15 text-ok hover:bg-ok/25',
        )}
      >
        {icon}
        <span className="truncate">{label}</span>
      </button>
      {dialog}
    </div>
  );
}
