import { Outlet } from 'react-router-dom';
import { Sidebar } from '@/components/Sidebar';
import { MobileNav } from '@/components/MobileNav';

export function AppShell() {
  return (
    <div className="min-h-[100dvh] bg-bg bg-glow-top">
      <Sidebar />
      <MobileNav />

      <main className="md:pl-60">
        {/* En celular deja espacio para la barra inferior (4rem + zona segura + aire). */}
        <div className="mx-auto w-full max-w-2xl px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 md:py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
