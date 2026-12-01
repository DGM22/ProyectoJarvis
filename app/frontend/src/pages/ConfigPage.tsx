import { AccountsPanel } from '@/components/AccountsPanel';
import { AttentionModePanel } from '@/components/AttentionModePanel';
import { CameraLiveView } from '@/components/CameraLiveView';
import { DevicesPanel } from '@/components/DevicesPanel';
import { HouseholdPanel } from '@/components/HouseholdPanel';
import { VisitorRulesPanel } from '@/components/VisitorRulesPanel';
import { VoiceSelector } from '@/components/VoiceSelector';
import { WakeWordSettings } from '@/components/WakeWordSettings';
import { useCurrentUser } from '@/providers/AuthProvider';
import { useVoiceSession } from '@/providers/VoiceSessionProvider';

export function ConfigPage() {
  const {
    voice,
    setVoice,
    isActive,
    wakeWordEnabled,
    setWakeWordEnabled,
    wakeWordStatus,
  } = useVoiceSession();
  const user = useCurrentUser();

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="m-0 text-[28px] font-semibold leading-tight text-text-hi md:text-display">
          Configuración
        </h1>
        <p className="mt-1 text-sm text-text-mid md:mt-2 md:text-body">
          Voz, casa y dispositivos de Jarvis.
        </p>
      </header>

      <section>
        <h2 className="mb-1 text-title text-text-hi">Atención de la puerta</h2>
        <p className="mb-4 text-sm text-text-mid">Qué pasa cuando alguien toca el timbre.</p>
        <AttentionModePanel />
      </section>

      <section>
        <h2 className="mb-1 text-title text-text-hi">Excepciones de visitantes</h2>
        <p className="mb-4 text-sm text-text-mid">
          Visitas que Jarvis atiende solo, como paquetes que se dejan en un lugar.
        </p>
        <VisitorRulesPanel />
      </section>

      <section>
        <h2 className="mb-4 text-title text-text-hi">Voz</h2>
        <VoiceSelector value={voice} disabled={isActive} onChange={setVoice} />
      </section>

      <section>
        <h2 className="mb-4 text-title text-text-hi">Activación por voz</h2>
        <WakeWordSettings
          enabled={wakeWordEnabled}
          status={wakeWordStatus}
          disabled={isActive}
          onToggle={setWakeWordEnabled}
        />
      </section>

      <section>
        <h2 className="mb-4 text-title text-text-hi">Casa</h2>
        <HouseholdPanel />
      </section>

      {user?.role === 'owner' && (
        <section>
          <h2 className="mb-1 text-title text-text-hi">Cuentas</h2>
          <p className="mb-4 text-sm text-text-mid">Quién puede entrar a la app.</p>
          <AccountsPanel />
        </section>
      )}

      <section>
        <h2 className="mb-4 text-title text-text-hi">Dispositivos</h2>
        <div className="flex flex-col gap-4">
          <CameraLiveView />
          <DevicesPanel disabled={isActive} />
        </div>
      </section>
    </div>
  );
}
