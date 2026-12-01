import { useState } from 'react';
import { Hand, Mic, MicOff, PhoneOff, VideoOff } from 'lucide-react';
import { CameraLiveView } from '@/components/CameraLiveView';
import { IntercomStage, RoundButton } from '@/components/IntercomUi';
import { OpenDoorButton } from '@/components/OpenDoorButton';
import { useCameraStream } from '@/hooks/useCameraStream';
import { useIntercom } from '@/hooks/useIntercom';
import type { DeviceDto } from '@/lib/api/devices';
import { useVoiceSession } from '@/providers/VoiceSessionProvider';

/**
 * La puerta a la que se habla: la de la cámara si su voz está conectada; si
 * no, el primer dispositivo con voz en línea. La cámara no es requisito.
 */
function pickDoorDevice(devices: DeviceDto[], cameraDeviceId: number | null): DeviceDto | null {
  const online = devices.filter((device) => device.online);
  return online.find((device) => device.id === cameraDeviceId) ?? online[0] ?? null;
}

/**
 * La puerta en vivo: ves la cámara y, cuando quieras, hablas por la bocina sin
 * que nadie toque (tipo Ring). Si un visitante toca el timbre mientras tanto,
 * la sesión se corta sola y suena la llamada normal.
 */
export function DoorLive({ devices }: { devices: DeviceDto[] }) {
  const camera = useCameraStream(true);
  const voice = useVoiceSession();
  const [talking, setTalking] = useState(false);
  const door = pickDoorDevice(devices, camera.deviceId);
  const deviceId = door?.id ?? null;
  const intercom = useIntercom(
    deviceId !== null ? { kind: 'live', deviceId } : null,
    talking && deviceId !== null,
  );

  // Si el servidor corta la sesión (tocaron, puerta offline…) se vuelve a "ver".
  const ended = talking && (intercom.status === 'ended' || intercom.status === 'error');
  const active = talking && !ended;
  const canTalk = deviceId !== null && !voice.isActive;
  const cameraLive = camera.status === 'online' || camera.frameUrl !== null;

  const stop = () => {
    if (intercom.status === 'on' || intercom.status === 'connecting') {
      intercom.stop('close');
    }
    setTalking(false);
  };

  return (
    <section className="w-full space-y-3">
      {cameraLive ? (
        <CameraLiveView compact stream={camera} imageClassName="max-h-[50dvh] md:max-h-[420px]" />
      ) : (
        <div className="flex items-center gap-3 rounded-card border border-border bg-raised px-4 py-3.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-overlay text-text-low">
            <VideoOff size={17} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-text-hi">Cámara sin señal</p>
            <p className="text-xs text-text-mid">
              {door ? 'Puedes hablar y abrir la puerta de todos modos.' : 'Esperando a la puerta…'}
            </p>
          </div>
        </div>
      )}

      {!active ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={!canTalk}
              onClick={() => setTalking(true)}
              className="flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-accent-400/70 bg-accent-wash px-3 py-3 text-base font-semibold text-accent-400 transition-colors hover:border-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mic size={18} />
              Hablar
            </button>
            <OpenDoorButton deviceId={deviceId} disabled={deviceId === null} />
          </div>
          {ended && intercom.error && (
            <p role="alert" className="text-center text-sm text-danger-soft">
              {intercom.error}
            </p>
          )}
          {ended && !intercom.error && (
            <p className="text-center text-sm text-text-mid">La conversación terminó.</p>
          )}
          {!canTalk && (
            <p className="text-center text-xs text-text-low">
              {voice.isActive && deviceId !== null
                ? 'Termina tu llamada con Jarvis para hablar con la puerta.'
                : 'La puerta debe estar en línea para hablar o abrir.'}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-accent-600 bg-surface p-4 shadow-glow sm:p-5">
          <div className="flex flex-col items-center gap-3 text-center">
            <IntercomStage
              intercom={intercom}
              connectingText="Conectando con la puerta…"
              listeningText="Habla cuando quieras; escuchando la puerta"
              peerLabel="Puerta"
              peerHearsText="La puerta te está escuchando"
            />
          </div>

          {intercom.pushToTalk && intercom.status === 'on' && (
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

          <div className="flex items-end justify-center gap-5 sm:gap-8">
            <RoundButton
              label={intercom.muted ? 'Activar mic' : 'Silenciar'}
              active={intercom.muted}
              onClick={() => intercom.setMuted(!intercom.muted)}
            >
              {intercom.muted ? <MicOff size={22} /> : <Mic size={22} />}
            </RoundButton>
            <RoundButton label="Colgar" tone="danger" onClick={stop}>
              <PhoneOff size={26} />
            </RoundButton>
            <RoundButton
              label="Mantener"
              active={intercom.pushToTalk}
              onClick={() => intercom.setPushToTalk(!intercom.pushToTalk)}
            >
              <Hand size={22} />
            </RoundButton>
            <OpenDoorButton variant="round" deviceId={deviceId} />
          </div>
        </div>
      )}
    </section>
  );
}
