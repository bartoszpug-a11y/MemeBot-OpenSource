import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg } from './api';
import { socket } from './ws';

/**
 * Loads data on mount, then every `intervalMs` (fallback for WS), on tab focus and after WS reconnects.
 */
export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  deps: readonly unknown[] = [],
  onData?: (d: T) => void,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  const onDataRef = useRef(onData);
  fnRef.current = fn;
  onDataRef.current = onData;

  const reload = useCallback(async () => {
    try {
      const d = await fnRef.current();
      setData(d);
      setError(null);
      onDataRef.current?.(d);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const run = () => {
      if (alive && document.visibilityState === 'visible') void reload();
    };
    void reload();
    const id = window.setInterval(run, intervalMs);
    document.addEventListener('visibilitychange', run);
    const off = socket.onReconnect(run);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', run);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, reload, ...deps]);

  return { data, error, loading, reload, setData };
}

/** Re-render every `ms` so relative times stay fresh. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    h();
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

/** Hash router: "#/scanner?x=1" → { path: 'scanner', params } */
export function useHashRoute(): { path: string; params: URLSearchParams } {
  const parse = () => {
    const h = location.hash.replace(/^#\/?/, '');
    const [p, q] = h.split('?');
    return { path: p || 'dashboard', params: new URLSearchParams(q ?? '') };
  };
  const [r, setR] = useState(parse);
  useEffect(() => {
    const h = () => setR(parse());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return r;
}

export const navigate = (path: string) => {
  location.hash = `/${path}`;
};

/** Async action helper with busy flag. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}
