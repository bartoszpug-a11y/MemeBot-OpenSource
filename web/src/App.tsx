import { lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { Shell } from './components/Layout';
import { SkeletonRows } from './components/ui';
import { api, ApiError, getToken, setUnauthorizedHandler } from './lib/api';
import { useHashRoute } from './lib/hooks';
import { useStore } from './lib/store';
import { socket } from './lib/ws';
import Login from './pages/Login';

const PAGES: Record<string, LazyExoticComponent<ComponentType>> = {
  dashboard: lazy(() => import('./pages/Dashboard')),
  scanner: lazy(() => import('./pages/Scanner')),
  trending: lazy(() => import('./pages/Trending')),
  smart: lazy(() => import('./pages/SmartMoney')),
  security: lazy(() => import('./pages/Security')),
  ai: lazy(() => import('./pages/Ai')),
  history: lazy(() => import('./pages/History')),
  integrations: lazy(() => import('./pages/Integrations')),
  settings: lazy(() => import('./pages/Settings')),
};

/** Global data: status / portfolio / notifications with WS + periodic REST fallback. */
function useGlobalData(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const s = useStore.getState();
    const loadStatus = () => api.status().then(s.setStatus).catch(() => {});
    const loadPortfolio = () => api.portfolio().then(s.setPortfolio).catch(() => {});
    const loadNotif = () => api.notifications(100).then(s.setNotifications).catch(() => {});
    const all = () => {
      if (document.visibilityState !== 'visible') return;
      void loadStatus();
      void loadPortfolio();
    };
    void loadStatus();
    void loadPortfolio();
    void loadNotif();
    socket.start();
    const off = socket.onReconnect(() => {
      all();
      void loadNotif();
    });
    const a = window.setInterval(all, 20000);
    const b = window.setInterval(() => document.visibilityState === 'visible' && void loadNotif(), 45000);
    return () => {
      off();
      window.clearInterval(a);
      window.clearInterval(b);
      socket.stop();
    };
  }, [enabled]);
}

export default function App() {
  const auth = useStore((s) => s.auth);
  const setAuth = useStore((s) => s.setAuth);
  const { path } = useHashRoute();
  const [checkNonce, setCheckNonce] = useState(0);

  useEffect(() => {
    setUnauthorizedHandler(() => useStore.getState().setAuth('login', true));
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .auth()
      .then((r) => alive && setAuth(r.required && !r.ok ? 'login' : 'ok', r.required))
      .catch((e: unknown) => {
        if (!alive) return;
        // 401 handled by the handler; backend unreachable → still show the app (with offline indicators)
        if (!(e instanceof ApiError && e.status === 401)) setAuth('ok');
      });
    return () => {
      alive = false;
    };
  }, [checkNonce, setAuth]);

  useGlobalData(auth === 'ok');

  if (auth === 'checking') {
    return (
      <div className="grid h-full place-items-center">
        <div className="flex items-center gap-3 text-muted">
          <img src="/icon.svg" alt="" className="size-8 animate-pulse" />
          <span className="text-[13px]">Łączenie z botem…</span>
        </div>
      </div>
    );
  }
  if (auth === 'login') return <Login onDone={() => setCheckNonce((n) => n + 1)} hadToken={!!getToken()} />;

  const Page = PAGES[path] ?? PAGES.dashboard;
  return (
    <Shell path={PAGES[path] ? path : 'dashboard'}>
      <Suspense fallback={<SkeletonRows rows={8} />}>
        <div key={path} className="animate-fade-in">
          <Page />
        </div>
      </Suspense>
    </Shell>
  );
}
