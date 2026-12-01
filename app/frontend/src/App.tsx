import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import { JarvisGraphOrb } from '@/components/JarvisGraphOrb';
import { AppShell } from '@/layouts/AppShell';
import { HomePage } from '@/pages/HomePage';
import { ConfigPage } from '@/pages/ConfigPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { LoginPage } from '@/pages/LoginPage';
import { CALL_PATH, IncomingDoorbellCall } from '@/components/IncomingDoorbellCall';
import { ThreatAlert } from '@/components/ThreatAlert';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';
import { VoiceSessionProvider } from '@/providers/VoiceSessionProvider';

/** La app completa (sockets de voz, cámara y timbre) solo existe con sesión. */
function AuthenticatedApp() {
  return (
    // El provider vive por encima del router: la sesión de voz y el listener de
    // "Hey Jarvis" sobreviven a cualquier cambio de ruta.
    <VoiceSessionProvider>
      <BrowserRouter>
        <>
          {/* Fuera de las rutas: el timbre suena en cualquier página y la
              llamada (sockets de cámara e interfón) sobrevive a la navegación.
              En /call se ve a pantalla completa; en otra página, como burbuja. */}
          <IncomingDoorbellCall />
          {/* Amenaza en la puerta: pantalla roja encima de todo, aparte del timbre. */}
          <ThreatAlert />
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<HomePage />} />
              <Route path="visits" element={<HistoryPage />} />
              <Route path="config" element={<ConfigPage />} />
            </Route>
            {/* La pantalla de la llamada la dibuja IncomingDoorbellCall. */}
            <Route path={CALL_PATH} element={null} />
            {/* La vista de chat se quitó. */}
            <Route path="session" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </>
      </BrowserRouter>
    </VoiceSessionProvider>
  );
}

function AuthGate() {
  const { state } = useAuth();
  if (state.status === 'loading' || state.status === 'offline') {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-bg bg-glow-top">
        <JarvisGraphOrb state="connecting" size={72} />
        {state.status === 'offline' && (
          <p className="text-sm text-text-mid">No se pudo conectar con Jarvis. Reintentando…</p>
        )}
      </main>
    );
  }
  if (state.status === 'anonymous') {
    return <LoginPage setup={!state.hasUsers} />;
  }
  return <AuthenticatedApp />;
}

function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

export default App;
