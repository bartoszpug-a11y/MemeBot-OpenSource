import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  PlugZap,
  Bell,
  BrainCircuit,
  CheckCircle2,
  Flame,
  History,
  Info,
  LayoutDashboard,
  Menu,
  Radar,
  Settings as SettingsIcon,
  ShieldCheck,
  TriangleAlert,
  Wallet,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { useStore, type ConnState } from '../lib/store';
import { api } from '../lib/api';
import { navigate, useNow } from '../lib/hooks';
import { timeAgo } from '../lib/format';
import type { BotStatus, Notification } from '../types';
import { cx } from './ui';
import { ControlButton } from './control';
import { InstallBanner, OfflineBanner, UpdateBanner } from './pwa';

export interface NavItem {
  path: string;
  label: string;
  short: string;
  icon: LucideIcon;
}

export const NAV: NavItem[] = [
  { path: 'dashboard', label: 'Panel', short: 'Panel', icon: LayoutDashboard },
  { path: 'scanner', label: 'Skaner live', short: 'Skaner', icon: Radar },
  { path: 'trending', label: 'Trendy', short: 'Trendy', icon: Flame },
  { path: 'smart', label: 'Smart money', short: 'Smart', icon: Wallet },
  { path: 'security', label: 'Bezpieczeństwo', short: 'Security', icon: ShieldCheck },
  { path: 'ai', label: 'AI i strategie', short: 'AI', icon: BrainCircuit },
  { path: 'history', label: 'Historia', short: 'Historia', icon: History },
  { path: 'integrations', label: 'Integracje API', short: 'API', icon: PlugZap },
  { path: 'settings', label: 'Ustawienia', short: 'Ustaw.', icon: SettingsIcon },
];

const MOBILE_MAIN = ['dashboard', 'scanner', 'trending', 'ai'];

export function StatusPill({ status, compact }: { status: BotStatus | null; compact?: boolean }) {
  let label = 'Łączenie…';
  let cls = 'border-line-2 bg-panel-3 text-muted';
  let dot = 'bg-dim';
  if (status) {
    if (status.killSwitch) {
      label = 'STOP';
      cls = 'border-down/40 bg-down-soft/70 text-down';
      dot = 'bg-down';
    } else if (status.running) {
      label = 'Działa';
      cls = 'border-up/40 bg-up-soft/70 text-up';
      dot = 'bg-up animate-pulse-dot';
    } else {
      label = 'Wstrzymany';
      cls = 'border-warn/40 bg-warn-soft/70 text-warn';
      dot = 'bg-warn';
    }
  }
  return (
    <span className={cx('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-semibold', cls)} aria-label={`Status bota: ${label}`}>
      <span className={cx('size-2 rounded-full', dot)} />
      {!compact || status ? label : null}
    </span>
  );
}

export function PaperBadge() {
  return (
    <span
      title="Handel wirtualny – żadne prawdziwe środki nie są używane"
      className="inline-flex h-7 items-center rounded-full border border-accent/40 bg-accent-soft/70 px-2.5 text-[11px] font-bold tracking-[0.12em] text-accent"
    >
      PAPER
    </span>
  );
}

function ConnIndicator({ conn }: { conn: ConnState }) {
  const meta = {
    open: { label: 'Na żywo', cls: 'text-up', dot: 'bg-up' },
    connecting: { label: 'Łączenie', cls: 'text-warn', dot: 'bg-warn animate-pulse-dot' },
    closed: { label: 'Offline', cls: 'text-down', dot: 'bg-down animate-pulse-dot' },
  }[conn];
  return (
    <span className={cx('inline-flex items-center gap-1.5 text-[11px] font-medium', meta.cls)} title={`WebSocket: ${meta.label}`} role="status">
      <span className={cx('size-2 rounded-full', meta.dot)} />
      <span className="hidden sm:inline">{meta.label}</span>
    </span>
  );
}

const LEVEL_ICON: Record<Notification['level'], ReactNode> = {
  info: <Info size={15} className="text-accent" />,
  success: <CheckCircle2 size={15} className="text-up" />,
  warn: <TriangleAlert size={15} className="text-warn" />,
  error: <XCircle size={15} className="text-down" />,
};

function NotificationsButton() {
  const notifications = useStore((s) => s.notifications);
  const loaded = useStore((s) => s.notifLoaded);
  const markAllRead = useStore((s) => s.markAllRead);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState<Set<number>>(new Set());
  const unread = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const ref = useRef<HTMLDivElement>(null);
  const now = useNow(15000);

  const toggle = () => {
    if (!open) {
      setHighlight(new Set(notifications.filter((n) => !n.read).map((n) => n.id)));
      if (unread > 0) {
        api.markRead().catch(() => {});
        markAllRead();
      }
    }
    setOpen(!open);
  };

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      window.removeEventListener('keydown', k);
    };
  }, [open]);

  const list = (
    <div className="max-h-[min(70dvh,520px)] overflow-y-auto overscroll-contain">
      {!loaded ? (
        <div className="space-y-2 p-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-12" />
          ))}
        </div>
      ) : notifications.length === 0 ? (
        <p className="px-4 py-10 text-center text-[12px] text-muted">Brak powiadomień – bot nic jeszcze nie zgłosił.</p>
      ) : (
        <ul className="divide-y divide-line">
          {notifications.map((n) => (
            <li key={n.id} className={cx('flex gap-2.5 px-3 py-2.5 animate-fade-in', highlight.has(n.id) && 'bg-accent-soft/25')}>
              <span className="mt-0.5 shrink-0">{LEVEL_ICON[n.level]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-[13px] font-medium">{n.title}</p>
                  <span className="shrink-0 text-[11px] text-dim">{timeAgo(n.time, now)}</span>
                </div>
                <p className="break-words text-[12px] text-muted">{n.message}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div ref={ref} className="relative">
      <button
        onClick={toggle}
        aria-label={`Powiadomienia${unread ? ` (${unread} nieprzeczytanych)` : ''}`}
        aria-expanded={open}
        className="relative grid size-11 place-items-center rounded-lg text-muted transition-colors hover:bg-panel-3 hover:text-fg md:size-9"
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="num absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-down px-1 text-[10px] font-bold text-white md:right-0.5 md:top-0.5">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          {/* desktop dropdown */}
          <div className="absolute right-0 top-full z-50 mt-2 hidden w-[380px] overflow-hidden rounded-xl border border-line-2 bg-panel-2 shadow-2xl animate-slide-up md:block">
            <div className="border-b border-line px-3 py-2 text-[12px] font-semibold">Powiadomienia</div>
            {list}
          </div>
          {/* mobile sheet */}
          {createPortal(
            <div className="fixed inset-0 z-50 md:hidden">
              <div className="absolute inset-0 bg-black/60 animate-fade-in" onClick={() => setOpen(false)} />
              <div className="absolute inset-x-0 top-0 rounded-b-2xl border-b border-line-2 bg-panel-2 pt-safe shadow-2xl animate-fade-in">
                <div className="flex items-center justify-between border-b border-line px-3 py-1">
                  <span className="text-[13px] font-semibold">Powiadomienia</span>
                  <button aria-label="Zamknij" onClick={() => setOpen(false)} className="grid size-11 place-items-center text-muted">
                    <X size={18} />
                  </button>
                </div>
                {list}
              </div>
            </div>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+3.75rem)] z-[70] flex flex-col items-center gap-2 px-3 md:inset-x-auto md:right-4 md:top-auto md:bottom-4 md:items-end"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border bg-panel-2/95 px-3 py-2.5 shadow-2xl backdrop-blur animate-slide-up',
            t.level === 'error' ? 'border-down/40' : t.level === 'warn' ? 'border-warn/40' : t.level === 'success' ? 'border-up/40' : 'border-line-2',
          )}
        >
          <span className="mt-0.5">{LEVEL_ICON[t.level]}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">{t.title}</p>
            {t.message && <p className="line-clamp-3 break-words text-[12px] text-muted">{t.message}</p>}
          </div>
          <button aria-label="Zamknij" onClick={() => dismiss(t.id)} className="-m-1.5 grid size-9 shrink-0 place-items-center text-dim hover:text-fg">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const status = useStore((s) => s.status);
  const conn = useStore((s) => s.conn);
  const [moreOpen, setMoreOpen] = useState(false);
  const current = NAV.find((n) => n.path === path) ?? NAV[0];
  const moreActive = !MOBILE_MAIN.includes(path);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setMoreOpen(false);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [path]);

  return (
    <div className="flex h-full flex-col pl-safe pr-safe">
      {/* Sidebar (desktop) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[208px] flex-col border-r border-line bg-panel/70 pl-safe backdrop-blur lg:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-line px-4">
          <img src="/icon.svg" alt="" className="size-7" />
          <div className="leading-tight">
            <div className="text-[14px] font-bold tracking-tight">MemeBot</div>
            <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-dim">paper terminal</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Nawigacja">
          {NAV.map((n) => (
            <a
              key={n.path}
              href={`#/${n.path}`}
              aria-current={n.path === path ? 'page' : undefined}
              className={cx(
                'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
                n.path === path ? 'bg-panel-3 text-fg shadow-[inset_2px_0_0_var(--color-accent)]' : 'text-muted hover:bg-panel-2 hover:text-fg',
              )}
            >
              <n.icon size={16} />
              {n.label}
            </a>
          ))}
        </nav>
        <div className="border-t border-line p-3 text-[11px] text-dim">
          <div className="flex items-center justify-between">
            <span>v{status?.version ?? '—'}</span>
            <ConnIndicator conn={conn} />
          </div>
        </div>
      </aside>

      <div className="flex min-h-0 flex-1 flex-col lg:pl-[208px]">
        {/* Header (outside the scroll area: never moves) */}
        <header className="relative z-40 shrink-0 border-b border-line bg-bg/85 pt-safe backdrop-blur-md">
          <div className="flex h-14 items-center gap-2 px-3 sm:px-4">
            <img src="/icon.svg" alt="" className="size-7 lg:hidden" />
            <span className="truncate text-[14px] font-semibold lg:hidden">{current.label}</span>
            <span className="hidden text-[14px] font-semibold lg:inline">{current.label}</span>
            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              <ConnIndicator conn={conn} />
              <StatusPill status={status} />
              <span className="hidden sm:inline-flex">
                <PaperBadge />
              </span>
              <ControlButton />
              <NotificationsButton />
            </div>
          </div>
        </header>

        <div ref={scrollRef} data-scroll-root className="scroll-root min-h-0 flex-1">
          <main className="mx-auto w-full max-w-[1680px] px-3 pb-6 pt-3 sm:px-4 sm:pt-4 lg:pb-8">
            <OfflineBanner />
            <InstallBanner />
            {children}
          </main>
        </div>
      </div>

      {/* Bottom tab bar (mobile/tablet): last item of the shell, outside the scroll area, so it never moves */}
      <nav aria-label="Nawigacja" data-tabbar className="relative z-40 shrink-0 border-t border-line bg-panel/95 pb-safe backdrop-blur-md lg:hidden">
        <div className="grid grid-cols-5">
          {NAV.filter((n) => MOBILE_MAIN.includes(n.path)).map((n) => (
            <a
              key={n.path}
              href={`#/${n.path}`}
              aria-current={n.path === path ? 'page' : undefined}
              className={cx(
                'flex h-14 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
                n.path === path ? 'text-accent' : 'text-muted',
              )}
            >
              <n.icon size={20} />
              {n.short}
            </a>
          ))}
          <button
            onClick={() => setMoreOpen(true)}
            className={cx('flex h-14 flex-col items-center justify-center gap-0.5 text-[10px] font-medium', moreActive ? 'text-accent' : 'text-muted')}
          >
            <Menu size={20} />
            Więcej
          </button>
        </div>
      </nav>

      {moreOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Więcej">
            <div className="absolute inset-0 bg-black/60 animate-fade-in" onClick={() => setMoreOpen(false)} />
            <div className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line-2 bg-panel-2 pb-safe animate-slide-up">
              <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2" />
              <div className="grid grid-cols-2 gap-2 p-3">
                {NAV.filter((n) => !MOBILE_MAIN.includes(n.path)).map((n) => (
                  <button
                    key={n.path}
                    onClick={() => navigate(n.path)}
                    className={cx(
                      'flex h-14 items-center gap-3 rounded-xl border px-3 text-left text-[13px] font-medium',
                      n.path === path ? 'border-accent/50 bg-accent-soft/40 text-fg' : 'border-line bg-panel text-muted',
                    )}
                  >
                    <n.icon size={18} />
                    {n.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between px-4 pb-3 text-[11px] text-dim">
                <PaperBadge />
                <span>v{status?.version ?? '—'}</span>
              </div>
            </div>
          </div>,
          document.body,
        )}

      <UpdateBanner />
      <Toasts />
    </div>
  );
}
