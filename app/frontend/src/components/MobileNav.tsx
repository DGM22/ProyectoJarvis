import { NavLink } from 'react-router-dom';
import { Home, Settings, LogOut, DoorOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { JarvisGraphOrb, type OrbState } from '@/components/JarvisGraphOrb';
import { useAuth, useCurrentUser } from '@/providers/AuthProvider';
import { useVoiceSession } from '@/providers/VoiceSessionProvider';
import type { VoiceChatStatus } from '@/types/realtime';

const NAV_ITEMS = [
  { to: '/', label: 'Inicio', icon: Home },
  { to: '/visits', label: 'Visitas', icon: DoorOpen },
  { to: '/config', label: 'Ajustes', icon: Settings },
] as const;

function toHeaderOrbState(status: VoiceChatStatus, muted: boolean): OrbState {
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

/**
 * Navegación del celular: cabecera delgada arriba (marca + cerrar sesión) y
 * barra de pestañas fija abajo, al alcance del pulgar. En escritorio la
 * navegación vive en `Sidebar`.
 */
export function MobileNav() {
  const { status, muted, stop } = useVoiceSession();
  const orbState = toHeaderOrbState(status, muted);
  const user = useCurrentUser();
  const { logout } = useAuth();

  return (
    // El sticky va en el contenedor: dentro de él la cabecera no tendría por dónde pegarse.
    <div className="sticky top-0 z-30 md:hidden">
      {/* La zona segura (notch) va como padding aparte: la barra conserva sus 56 px. */}
      <header className="border-b border-border bg-surface/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="flex h-14 items-center justify-between gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))]">
          <div className="flex min-w-0 items-center gap-2.5">
            <JarvisGraphOrb state={orbState} size={28} />
            <span className="truncate font-mono text-mono uppercase tracking-widest text-accent-400">
              Proyecto Jarvis
            </span>
          </div>
          {user && (
            <button
              type="button"
              onClick={() => {
                stop();
                void logout();
              }}
              aria-label={`Cerrar sesión de @${user.username}`}
              title={`Cerrar sesión (@${user.username})`}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-low transition-colors hover:bg-raised hover:text-danger-soft active:bg-raised"
            >
              <LogOut size={19} />
            </button>
          )}
        </div>
      </header>

      {/* Barra de pestañas al alcance del pulgar: una columna por destino. */}
      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
      >
        <div
          className="mx-auto grid max-w-md px-2"
          style={{ gridTemplateColumns: `repeat(${NAV_ITEMS.length}, minmax(0, 1fr))` }}
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex h-16 select-none flex-col items-center justify-center gap-1 text-xs font-medium transition-colors [-webkit-tap-highlight-color:transparent]',
                  isActive ? 'text-accent-400' : 'text-text-low active:text-text-hi',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      'flex h-8 w-16 items-center justify-center rounded-full transition-colors',
                      isActive && 'bg-accent-wash',
                    )}
                  >
                    <Icon size={22} strokeWidth={isActive ? 2.25 : 1.75} />
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
