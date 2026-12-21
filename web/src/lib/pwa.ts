import { create } from 'zustand';
import { api } from './api';
import { useStore } from './store';

/* ---------- platform detection ---------- */

export const isIos = (): boolean => {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as Mac; detect via touch points
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
};

export const isStandalone = (): boolean =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;

const swSupported = () => 'serviceWorker' in navigator && window.isSecureContext;

/* ---------- PWA state ---------- */

interface PwaState {
  online: boolean;
  /** a new service worker is installed and waiting */
  updateReady: boolean;
  /** time of the last persisted snapshot restored at boot (offline fallback) */
  restoredAt: number | null;
}

export const usePwa = create<PwaState>()(() => ({
  online: navigator.onLine,
  updateReady: false,
  restoredAt: null,
}));

let waiting: ServiceWorker | null = null;
let reloading = false;

/** Registers /sw.js (production builds on secure contexts only) and watches for updates. */
export function registerServiceWorker() {
  window.addEventListener('online', () => usePwa.setState({ online: true }));
  window.addEventListener('offline', () => usePwa.setState({ online: false }));

  if (!import.meta.env.PROD || !swSupported()) return;

  const markWaiting = (w: ServiceWorker | null) => {
    if (!w || !navigator.serviceWorker.controller) return; // first install → nothing to update
    waiting = w;
    usePwa.setState({ updateReady: true });
  };

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        markWaiting(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          nw?.addEventListener('statechange', () => {
            if (nw.state === 'installed') markWaiting(nw);
          });
        });
        // check for a new version when the app comes back to the foreground
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  });
}

export function applyUpdate() {
  if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' });
  else location.reload();
}

/* ---------- last-known data snapshot (offline) ---------- */

const SNAP_KEY = 'memebot.snapshot.v1';

interface Snapshot {
  at: number;
  status: ReturnType<typeof useStore.getState>['status'];
  portfolio: ReturnType<typeof useStore.getState>['portfolio'];
  openPositions: ReturnType<typeof useStore.getState>['openPositions'];
  trades: ReturnType<typeof useStore.getState>['trades'];
  notifications: ReturnType<typeof useStore.getState>['notifications'];
  equity: ReturnType<typeof useStore.getState>['equity'];
}

/** Restores the last real data received from the bot (so an offline launch is not blank) and keeps saving it. */
export function persistSnapshot() {
  try {
    const raw = localStorage.getItem(SNAP_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Snapshot;
      const cur = useStore.getState();
      if (!cur.portfolio && s.portfolio) {
        useStore.setState({
          status: s.status,
          portfolio: s.portfolio,
          primary: s.portfolio.strategy,
          openPositions: s.openPositions ?? [],
          openLoaded: true,
          trades: s.trades ?? [],
          tradesLoaded: true,
          notifications: s.notifications ?? [],
          notifLoaded: true,
          equity: s.equity ?? [],
          equityLoaded: (s.equity ?? []).length > 0,
        });
        usePwa.setState({ restoredAt: s.at });
      }
    }
  } catch {
    /* corrupt / private mode */
  }

  let timer: number | undefined;
  useStore.subscribe((st, prev) => {
    if (st.portfolio === prev.portfolio && st.openPositions === prev.openPositions && st.trades === prev.trades && st.status === prev.status) return;
    if (!st.portfolio) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const s = useStore.getState();
      if (!s.portfolio) return;
      const snap: Snapshot = {
        at: Date.now(),
        status: s.status,
        portfolio: s.portfolio,
        openPositions: s.openPositions,
        trades: s.trades.slice(0, 50),
        notifications: s.notifications.slice(0, 50),
        equity: s.equity.slice(-500),
      };
      try {
        localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
      } catch {
        /* quota */
      }
    }, 3000);
  });
}

export const clearSnapshot = () => {
  try {
    localStorage.removeItem(SNAP_KEY);
  } catch {
    /* ignore */
  }
};

/* ---------- Web Push ---------- */

export type PushState =
  | { kind: 'checking' }
  | { kind: 'insecure' }
  | { kind: 'unsupported' }
  | { kind: 'needs-install' }
  | { kind: 'no-sw' }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'on'; endpoint: string };

export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!swSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  if (reg?.active) return reg;
  // registration may still be installing
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => window.setTimeout(() => r(null), timeoutMs))]);
}

export async function getPushState(): Promise<PushState> {
  if (!window.isSecureContext) return { kind: 'insecure' };
  const hasPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!hasPush) return isIos() && !isStandalone() ? { kind: 'needs-install' } : { kind: 'unsupported' };
  if (Notification.permission === 'denied') return { kind: 'denied' };
  const reg = await getRegistration();
  if (!reg) return { kind: 'no-sw' };
  const sub = await reg.pushManager.getSubscription();
  return sub ? { kind: 'on', endpoint: sub.endpoint } : { kind: 'off' };
}

/** Must be called from a user gesture (tap). */
export async function enablePush(): Promise<PushState> {
  // Request permission first – on iOS this has to be the first await inside the gesture handler.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? { kind: 'denied' } : { kind: 'off' };
  const reg = await getRegistration();
  if (!reg) return { kind: 'no-sw' };
  const { publicKey } = await api.pushKey();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('Przeglądarka zwróciła niepełną subskrypcję');
  await api.pushSubscribe({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
  return { kind: 'on', endpoint: json.endpoint };
}

export async function disablePush(): Promise<PushState> {
  const reg = await getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  }
  return { kind: 'off' };
}

/** Light haptic feedback where supported (Android); a no-op on iOS Safari. */
export const haptic = (ms = 12) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* ignore */
  }
};
