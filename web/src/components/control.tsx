import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Gamepad2, OctagonX, Pause, Play, RotateCcw, X } from 'lucide-react';
import { api, errMsg } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { haptic } from '../lib/pwa';
import { useNow } from '../lib/hooks';
import { fmtDuration, fmtPct, fmtUsd, pnlColor, timeAgo } from '../lib/format';
import { Button, cx, inputCls, Modal } from './ui';
import { ClosePositionButton, totalPnl } from './trading';
import { PaperBadge, StatusPill } from './Layout';

/* ---------- shared bot actions ---------- */

export function useBotControl() {
  const status = useStore((s) => s.status);
  const setStatus = useStore((s) => s.setStatus);
  const [busy, setBusy] = useState<'start' | 'pause' | 'stop' | null>(null);

  const act = async (kind: 'start' | 'pause') => {
    haptic();
    setBusy(kind);
    try {
      const s = kind === 'start' ? await api.start() : await api.pause();
      setStatus(s);
      toast({
        level: 'success',
        title: kind === 'start' ? 'Bot uruchomiony' : 'Bot wstrzymany',
        message: kind === 'pause' ? 'Brak nowych wejść; otwarte pozycje są dalej zarządzane.' : undefined,
      });
    } catch (e) {
      toast({ level: 'error', title: 'Operacja nie powiodła się', message: errMsg(e) });
    } finally {
      setBusy(null);
    }
  };

  /** Returns true on success. */
  const stop = async (): Promise<boolean> => {
    haptic(30);
    setBusy('stop');
    try {
      const r = await api.stop();
      toast({ level: 'warn', title: 'AWARYJNY STOP wykonany', message: `Zamknięto pozycji: ${r.closed}. Kill switch aktywny.` });
      api.status().then(setStatus).catch(() => {});
      return true;
    } catch (e) {
      toast({ level: 'error', title: 'STOP nie powiódł się', message: errMsg(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const running = !!status?.running && !status.killSwitch;
  return { status, running, busy, start: () => act('start'), pause: () => act('pause'), stop };
}

export function StopConfirmModal({ open, onClose, busy, onConfirm }: { open: boolean; onClose: () => void; busy: boolean; onConfirm: () => void }) {
  const openCount = useStore((s) => s.openPositions.length);
  return (
    <Modal
      open={open}
      onClose={onClose}
      tone="danger"
      title="Awaryjny STOP"
      footer={
        <>
          <Button onClick={onClose}>Anuluj</Button>
          <Button variant="danger" loading={busy} onClick={onConfirm}>
            <OctagonX size={15} /> Zatrzymaj i zamknij wszystko
          </Button>
        </>
      }
    >
      <p>
        Włączy <b>kill switch</b> i natychmiast zamknie <b className="num">{openCount}</b> otwartych pozycji po cenie rynkowej (symulacja paper).
      </p>
      <p className="mt-2 text-muted">Bot nie otworzy nowych pozycji, dopóki nie klikniesz „Wznów”.</p>
    </Modal>
  );
}

const CAPITAL_PRESETS = [100, 200, 500];

export function ResetWalletModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: () => void }) {
  const [text, setText] = useState('200');
  const [busy, setBusy] = useState(false);
  const setPortfolio = useStore((s) => s.setPortfolio);
  const capital = Number(text);
  const valid = Number.isFinite(capital) && capital >= 10 && capital <= 1_000_000;

  const doReset = async () => {
    if (!valid) return;
    haptic(30);
    setBusy(true);
    try {
      const r = await api.newTest(capital);
      setPortfolio(r.portfolio);
      useStore.getState().setOpenPositions([]);
      useStore.getState().setTrades([]);
      useStore.getState().setEquity([]);
      api.notifications().then((n) => useStore.getState().setNotifications(n)).catch(() => {});
      toast({
        level: r.backedUp ? 'success' : 'warn',
        title: 'Nowy test rozpoczęty',
        message: `Saldo początkowe: $${capital}. Poprzednie wyniki są w archiwum.${r.backedUp ? '' : ' Uwaga: kopia na GitHubie jeszcze nie zapisana.'}`,
      });
      onDone?.();
      onClose();
    } catch (e) {
      toast({ level: 'error', title: 'Reset nie powiódł się', message: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      tone="danger"
      title="Rozpocznij nowy test"
      footer={
        <>
          <Button onClick={onClose}>Anuluj</Button>
          <Button variant="danger" loading={busy} onClick={doReset} disabled={!valid}>
            <RotateCcw size={15} /> Rozpocznij nowy test
          </Button>
        </>
      }
    >
      <p>
        Portfel DEMO zacznie od nowa: saldo jak niżej, PNL i win rate 0, bez pozycji, historii transakcji i powiadomień. Otwarte pozycje
        zostaną usunięte bez sprzedaży. Dotychczasowe wyniki trafią do archiwum (AI nadal z nich wyciąga wnioski). Test trwa 72 h, a bot zostanie wstrzymany do
        ręcznego uruchomienia. Tylko paper trading.
      </p>
      <label className="mt-3 block">
        <span className="mb-1 block text-[12px] text-muted">Kapitał startowy (USD, 10 – 1 000 000)</span>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-dim">$</span>
          <input
            type="number"
            inputMode="decimal"
            min={10}
            max={1_000_000}
            value={text}
            aria-invalid={!valid}
            onChange={(e) => setText(e.target.value)}
            className={cx(inputCls, 'num pl-7 text-right', !valid && 'border-down/60')}
          />
        </div>
      </label>
      <div className="mt-2 flex gap-2">
        {CAPITAL_PRESETS.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setText(String(v))}
            className={cx(
              'num h-10 flex-1 rounded-lg border text-[13px] font-semibold',
              capital === v ? 'border-accent/60 bg-accent-soft/60 text-fg' : 'border-line-2 bg-panel text-muted',
            )}
          >
            ${v}
          </button>
        ))}
      </div>
    </Modal>
  );
}

/* ---------- mobile remote control sheet ---------- */

/** Header button (mobile/tablet) opening a bottom sheet with all bot controls – max 2 taps from any screen. */
export function ControlButton() {
  const [open, setOpen] = useState(false);
  const status = useStore((s) => s.status);
  const tone = status?.killSwitch ? 'text-down' : status?.running ? 'text-up' : 'text-warn';
  return (
    <>
      <button
        onClick={() => {
          haptic();
          setOpen(true);
        }}
        aria-label="Sterowanie botem"
        className={cx('relative grid size-11 place-items-center rounded-lg transition-colors hover:bg-panel-3 lg:hidden', tone)}
      >
        <Gamepad2 size={20} />
      </button>
      {open && <ControlSheet onClose={() => setOpen(false)} />}
    </>
  );
}

function ControlSheet({ onClose }: { onClose: () => void }) {
  const { status, running, busy, start, pause, stop } = useBotControl();
  const positions = useStore((s) => s.openPositions);
  const portfolio = useStore((s) => s.portfolio);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const now = useNow(5000);

  return createPortal(
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Sterowanie botem">
      <div className="absolute inset-0 bg-black/60 animate-fade-in" onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line-2 bg-panel-2 pb-safe animate-slide-up">
        <div className="sticky top-0 z-10 bg-panel-2/95 backdrop-blur">
          <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2" />
          <div className="flex items-center justify-between gap-2 px-4 pt-1">
            <span className="text-[15px] font-semibold">Sterowanie botem</span>
            <button aria-label="Zamknij" onClick={onClose} className="-mr-2 grid size-11 place-items-center text-muted">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="px-4 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={status} />
            <PaperBadge />
            {status && (
              <span className="text-[12px] text-muted">
                uptime <span className="num text-fg/90">{fmtDuration(status.uptimeSec)}</span> · skan {timeAgo(status.lastScanAt, now)}
              </span>
            )}
          </div>
          {portfolio && (
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <MiniKpi label="Saldo" value={fmtUsd(portfolio.equity)} />
              <MiniKpi label="PnL" value={fmtUsd(portfolio.totalPnl, { sign: true })} cls={pnlColor(portfolio.totalPnl)} />
              <MiniKpi label="Dziś" value={fmtUsd(portfolio.todayPnl, { sign: true })} cls={pnlColor(portfolio.todayPnl)} />
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2">
            {running ? (
              <Button variant="outline" size="lg" className="h-14 text-[15px]" onClick={pause} loading={busy === 'pause'} disabled={!status}>
                <Pause size={18} /> Pauza
              </Button>
            ) : (
              <Button variant="success" size="lg" className="h-14 text-[15px]" onClick={start} loading={busy === 'start'} disabled={!status}>
                <Play size={18} /> {status?.killSwitch ? 'Wznów' : 'Start'}
              </Button>
            )}
            <Button
              variant="outline"
              size="lg"
              className="h-14 border-down/40 text-[15px] text-down"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw size={18} /> Reset portfela
            </Button>
          </div>
          <Button variant="danger" size="lg" className="mt-2 h-16 w-full text-[16px] tracking-wide" onClick={() => setConfirmStop(true)}>
            <OctagonX size={22} /> AWARYJNY STOP
          </Button>

          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
              <span>Otwarte pozycje ({positions.length})</span>
            </div>
            {positions.length === 0 ? (
              <p className="rounded-lg border border-line bg-panel px-3 py-4 text-center text-[12px] text-muted">Brak otwartych pozycji.</p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
                {positions.map((p) => {
                  const pnl = totalPnl(p);
                  return (
                    <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold">{p.symbol}</div>
                        <div className="num text-[11px] text-dim">{fmtUsd(p.sizeUsd)}</div>
                      </div>
                      <div className={cx('num text-right text-[12px]', pnlColor(pnl))}>
                        <div>{fmtUsd(pnl, { sign: true })}</div>
                        <div>{fmtPct(p.pnlPct)}</div>
                      </div>
                      <ClosePositionButton p={p} size="md" />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      <StopConfirmModal
        open={confirmStop}
        onClose={() => setConfirmStop(false)}
        busy={busy === 'stop'}
        onConfirm={async () => {
          if (await stop()) setConfirmStop(false);
        }}
      />
      <ResetWalletModal open={confirmReset} onClose={() => setConfirmReset(false)} />
    </div>,
    document.body,
  );
}

function MiniKpi({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-panel px-2 py-2">
      <div className="text-[10px] uppercase tracking-wider text-dim">{label}</div>
      <div className={cx('num truncate text-[14px] font-semibold', cls)}>{value}</div>
    </div>
  );
}
