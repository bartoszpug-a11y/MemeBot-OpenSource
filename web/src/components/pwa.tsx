import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BellOff, BellRing, CheckCircle2, CircleSlash, Download, PlugZap, RefreshCw, Share, SquarePlus, WifiOff, X, XCircle } from 'lucide-react';
import { api, errMsg } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { applyUpdate, disablePush, enablePush, getPushState, haptic, isIos, isStandalone, usePwa, type PushState } from '../lib/pwa';
import { fmtDateTime, fmtNum } from '../lib/format';
import type { IntegrationResult } from '../types';
import { Badge, Button, Card, cx, Empty } from './ui';

/* ---------- banners (rendered by Shell) ---------- */

const INSTALL_DISMISS_KEY = 'memebot.installBanner.dismissed';

/** iOS Safari, not installed → how to add the app to the Home Screen. */
export function InstallBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(INSTALL_DISMISS_KEY) === '1';
    } catch {
      /* ignore */
    }
    setShow(isIos() && !isStandalone() && !dismissed);
  }, []);
  if (!show) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
    setShow(false);
  };
  return (
    <div className="mb-3 flex items-start gap-3 rounded-xl border border-accent/30 bg-accent-soft/30 p-3 animate-fade-in" role="note">
      <Download size={18} className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 text-[12.5px]">
        <p className="font-semibold">Zainstaluj MemeBot na iPhonie</p>
        <p className="mt-0.5 text-muted">
          W Safari stuknij <Share size={13} className="inline -translate-y-px text-accent" aria-label="Udostępnij" /> <b className="text-fg">Udostępnij</b> →{' '}
          <SquarePlus size={13} className="inline -translate-y-px text-accent" aria-hidden /> <b className="text-fg">Do ekranu początkowego</b> → <b className="text-fg">Dodaj</b>.
          Aplikacja otworzy się na pełnym ekranie i będzie mogła wysyłać powiadomienia (iOS 16.4+).
        </p>
      </div>
      <button aria-label="Ukryj" onClick={dismiss} className="-m-1.5 grid size-10 shrink-0 place-items-center text-dim hover:text-fg">
        <X size={16} />
      </button>
    </div>
  );
}

/** Small toast when a new service worker version is waiting. */
export function UpdateBanner() {
  const ready = usePwa((s) => s.updateReady);
  if (!ready) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-[65] flex justify-center px-3 lg:bottom-4 lg:left-[208px]">
      <div className="flex items-center gap-3 rounded-full border border-accent/40 bg-panel-2/95 py-1.5 pl-4 pr-1.5 text-[13px] shadow-2xl backdrop-blur animate-slide-up">
        <span>Nowa wersja aplikacji</span>
        <Button size="sm" variant="primary" className="rounded-full" onClick={applyUpdate}>
          <RefreshCw size={14} /> Odśwież
        </Button>
      </div>
    </div>
  );
}

/** Offline / backend unreachable → keep showing the last data with a clear note. */
export function OfflineBanner() {
  const online = usePwa((s) => s.online);
  const restoredAt = usePwa((s) => s.restoredAt);
  const conn = useStore((s) => s.conn);
  const lastMsgAt = useStore((s) => s.lastMsgAt);
  // only complain about the socket after it has been down for a moment (avoids flashing on reconnects)
  const [socketDown, setSocketDown] = useState(false);
  useEffect(() => {
    if (conn !== 'closed') {
      setSocketDown(false);
      return;
    }
    const id = window.setTimeout(() => setSocketDown(true), 6000);
    return () => window.clearTimeout(id);
  }, [conn]);

  if (online && !socketDown) return null;
  const since = lastMsgAt || restoredAt;
  return (
    <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-warn/35 bg-warn-soft/40 px-3 py-2 text-[12.5px] animate-fade-in" role="status">
      <WifiOff size={16} className="shrink-0 text-warn" />
      <div className="min-w-0 flex-1">
        <span className="font-semibold text-warn">Brak połączenia – pokazuję ostatnie dane</span>
        <span className="block text-[11px] text-muted">
          {!online ? 'Telefon jest offline.' : 'Serwer bota nie odpowiada – ponawiam połączenie.'}
          {since ? ` Dane z ${fmtDateTime(since)}.` : ''}
        </span>
      </div>
    </div>
  );
}

/* ---------- Settings: push notifications ---------- */

const PUSH_META: Record<PushState['kind'], { label: string; tone: 'up' | 'warn' | 'down' | 'muted'; text: ReactNode }> = {
  checking: { label: 'Sprawdzam…', tone: 'muted', text: 'Sprawdzam obsługę powiadomień w tej przeglądarce.' },
  insecure: {
    label: 'Wymaga HTTPS',
    tone: 'warn',
    text: 'Powiadomienia działają tylko przez HTTPS. Otwórz panel przez adres https:// z Tailscale (tailscale serve) lub Render.',
  },
  unsupported: { label: 'Nieobsługiwane', tone: 'muted', text: 'Ta przeglądarka nie obsługuje powiadomień Web Push.' },
  'needs-install': {
    label: 'Zainstaluj aplikację',
    tone: 'warn',
    text: (
      <>
        Na iPhonie powiadomienia działają tylko w aplikacji dodanej do ekranu początkowego (iOS 16.4+). W Safari: <b className="text-fg">Udostępnij → Do ekranu
        początkowego</b>, następnie otwórz MemeBot z ikony i wróć tutaj.
      </>
    ),
  },
  'no-sw': {
    label: 'Brak service workera',
    tone: 'warn',
    text: 'Service worker nie jest aktywny (wersja deweloperska lub pierwsze uruchomienie). Odśwież stronę w wersji produkcyjnej.',
  },
  denied: {
    label: 'Zablokowane',
    tone: 'down',
    text: 'Powiadomienia zostały zablokowane. Na iPhonie: Ustawienia → Powiadomienia → MemeBot → Zezwalaj na powiadomienia.',
  },
  off: { label: 'Wyłączone', tone: 'muted', text: 'Otrzymuj alerty o kupnie, sprzedaży, AWARYJNYM STOPIE i błędach bota prosto na ekran blokady.' },
  on: { label: 'Włączone', tone: 'up', text: 'To urządzenie otrzymuje powiadomienia o transakcjach i ważnych zdarzeniach bota.' },
};

export function PushCard() {
  const [state, setState] = useState<PushState>({ kind: 'checking' });
  const [busy, setBusy] = useState<'on' | 'off' | 'test' | null>(null);
  const [devices, setDevices] = useState<number | null>(null);

  const refresh = useCallback(() => {
    getPushState()
      .then(setState)
      .catch(() => setState({ kind: 'unsupported' }));
    api
      .pushKey()
      .then((k) => setDevices(k.subscriptions))
      .catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);

  const run = async (kind: 'on' | 'off' | 'test', fn: () => Promise<void>) => {
    haptic();
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      toast({ level: 'error', title: 'Powiadomienia – błąd', message: errMsg(e) });
    } finally {
      setBusy(null);
      api
        .pushKey()
        .then((k) => setDevices(k.subscriptions))
        .catch(() => {});
    }
  };

  const meta = PUSH_META[state.kind];
  return (
    <Card
      title="Powiadomienia na iPhonie"
      icon={<BellRing size={15} />}
      actions={
        <Badge tone={meta.tone} className="h-6 px-2 text-[12px]">
          {meta.label}
        </Badge>
      }
    >
      <p className="text-[12.5px] text-muted">{meta.text}</p>
      {devices !== null && (
        <p className="mt-1 text-[11px] text-dim">
          Zarejestrowane urządzenia na serwerze: <span className="num">{devices}</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {state.kind === 'on' ? (
          <>
            <Button
              variant="primary"
              loading={busy === 'test'}
              onClick={() =>
                run('test', async () => {
                  const r = await api.pushTest();
                  toast({
                    level: r.sent > 0 ? 'success' : 'warn',
                    title: r.sent > 0 ? 'Wysłano powiadomienie testowe' : 'Nie wysłano powiadomienia',
                    message: `Dostarczone: ${r.sent}, nieudane: ${r.failed}`,
                  });
                })
              }
            >
              <BellRing size={15} /> Wyślij test
            </Button>
            <Button
              loading={busy === 'off'}
              onClick={() =>
                run('off', async () => {
                  setState(await disablePush());
                  toast({ level: 'info', title: 'Powiadomienia wyłączone na tym urządzeniu' });
                })
              }
            >
              <BellOff size={15} /> Wyłącz
            </Button>
          </>
        ) : state.kind === 'off' || state.kind === 'checking' ? (
          <Button
            variant="primary"
            disabled={state.kind !== 'off'}
            loading={busy === 'on'}
            onClick={() =>
              run('on', async () => {
                const s = await enablePush();
                setState(s);
                if (s.kind === 'on') toast({ level: 'success', title: 'Powiadomienia włączone', message: 'Wyślij test, aby sprawdzić działanie.' });
                else if (s.kind === 'denied') toast({ level: 'warn', title: 'Odmówiono zgody na powiadomienia' });
              })
            }
          >
            <BellRing size={15} /> Włącz powiadomienia
          </Button>
        ) : (
          <Button onClick={refresh}>
            <RefreshCw size={15} /> Sprawdź ponownie
          </Button>
        )}
      </div>
      <p className="mt-3 text-[11px] text-dim">Telegram pozostaje opcjonalnym, dodatkowym kanałem (przełącznik „Alerty Telegram” poniżej).</p>
    </Card>
  );
}

/* ---------- Settings: integration self-test ---------- */

function ResultIcon({ r }: { r: IntegrationResult }) {
  if (r.ok === null) return <CircleSlash size={16} className="text-dim" aria-label="Nieskonfigurowane" />;
  return r.ok ? <CheckCircle2 size={16} className="text-up" aria-label="OK" /> : <XCircle size={16} className="text-down" aria-label="Błąd" />;
}

export function IntegrationsCard() {
  const [results, setResults] = useState<IntegrationResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const test = async () => {
    haptic();
    setBusy(true);
    setError(null);
    try {
      const r = await api.testIntegrations();
      setResults(r);
      setAt(Date.now());
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const ok = results?.filter((r) => r.ok === true).length ?? 0;
  const bad = results?.filter((r) => r.ok === false).length ?? 0;
  const off = results?.filter((r) => r.ok === null).length ?? 0;

  return (
    <Card
      title="Integracje – test połączeń"
      icon={<PlugZap size={15} />}
      bodyClass="p-0"
      actions={
        <Button size="sm" variant="primary" onClick={test} loading={busy}>
          <RefreshCw size={14} /> Testuj integracje
        </Button>
      }
    >
      <p className="border-b border-line px-3 py-2.5 text-[12px] text-warn sm:px-4">
        Klucze API wpisujesz tylko w pliku <code className="num rounded bg-panel-3 px-1">.env</code> na serwerze – nigdy w aplikacji ani w czacie.
      </p>
      {error && <p className="px-4 py-3 text-[12px] text-down">{error}</p>}
      {!results ? (
        busy ? (
          <ul className="space-y-2 p-3">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="skeleton h-12" />
            ))}
          </ul>
        ) : (
          <Empty title="Test nie był jeszcze uruchomiony" hint="Serwer wykona prawdziwe zapytanie do każdego źródła danych z kluczami z .env." />
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[11px] sm:px-4">
            <Badge tone="up">{ok} OK</Badge>
            <Badge tone="down">{bad} błąd</Badge>
            <Badge>{off} nieskonfig.</Badge>
            {at && <span className="ml-auto text-dim">test {fmtDateTime(at)}</span>}
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {results.map((r) => (
              <li key={r.id} className={cx('flex items-start gap-2.5 px-3 py-2.5 sm:px-4', r.ok === null && 'opacity-80')}>
                <span className="mt-0.5 shrink-0">
                  <ResultIcon r={r} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium">{r.name}</span>
                    {r.keyed ? <Badge tone={r.configured ? 'accent' : 'muted'}>{r.configured ? 'klucz ✓' : 'brak klucza'}</Badge> : <Badge>publiczne</Badge>}
                    {r.ms !== undefined && <span className="num text-[11px] text-dim">{fmtNum(r.ms)} ms</span>}
                  </div>
                  <p className={cx('break-words text-[12px]', r.ok === false ? 'text-down/90' : 'text-muted')}>{r.detail}</p>
                  {r.cost && <p className="text-[11px] text-dim">Koszt: {r.cost}</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
