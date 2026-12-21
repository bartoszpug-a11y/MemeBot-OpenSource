import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Chain, Position, Trade } from '../types';
import { api, errMsg } from '../lib/api';
import { toast } from '../lib/store';
import { useNow } from '../lib/hooks';
import { fmtAge, fmtDateTime, fmtPct, fmtPrice, fmtUsd, pnlColor } from '../lib/format';
import { Badge, Button, ChainBadge, cx, Flash, Modal, Pnl, SkeletonRows, Tip, TokenIcon } from './ui';

export type SelectToken = (t: { chain: Chain; address: string }) => void;

export const totalPnl = (p: Position) => p.realizedPnlUsd + p.unrealizedPnlUsd;

export function TpProgress({ p }: { p: Position }) {
  const levels = [...p.takeProfits].sort((a, b) => a.pct - b.pct);
  if (levels.length === 0) return <span className="text-dim">—</span>;
  const gain = p.entryPrice > 0 ? (p.currentPrice / p.entryPrice - 1) * 100 : 0;
  const next = levels.find((l) => !l.done);
  const prevPct = [...levels].reverse().find((l) => l.done)?.pct ?? 0;
  const progress = next ? Math.max(0, Math.min(1, (gain - prevPct) / (next.pct - prevPct || 1))) : 1;
  const tip = (
    <span className="block space-y-0.5">
      {levels.map((l, i) => (
        <span key={i} className="num flex justify-between gap-3">
          <span>
            TP{i + 1} +{l.pct}%
          </span>
          <span className={l.done ? 'text-up' : 'text-muted'}>
            sprzedaj {Math.round(l.sellFraction * 100)}% {l.done ? '✓' : ''}
          </span>
        </span>
      ))}
    </span>
  );
  return (
    <Tip content={tip} className="w-full min-w-[96px] flex-col gap-1">
      <span className="flex items-center gap-1">
        {levels.map((l, i) => (
          <span key={i} className={cx('h-1.5 flex-1 rounded-full', l.done ? 'bg-up' : 'bg-panel-3')} />
        ))}
      </span>
      <span className="flex items-center justify-between gap-2 text-[11px]">
        <span className="num text-muted">{next ? `→ +${next.pct}%` : 'wszystkie TP'}</span>
        {next && (
          <span className="h-1 w-10 overflow-hidden rounded-full bg-panel-3">
            <span className="block h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
          </span>
        )}
      </span>
    </Tip>
  );
}

export function ClosePositionButton({ p, size = 'sm', className }: { p: Position; size?: 'sm' | 'md'; className?: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pnl = totalPnl(p);
  const doClose = async () => {
    setBusy(true);
    try {
      await api.closePosition(p.id);
      toast({ level: 'success', title: `Zlecono zamknięcie ${p.symbol}` });
      setOpen(false);
    } catch (e) {
      toast({ level: 'error', title: 'Nie udało się zamknąć pozycji', message: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        size={size}
        variant="outline"
        className={cx('hover:border-down/60 hover:text-down', className)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <X size={14} /> Zamknij
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Zamknąć ${p.symbol}?`}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Anuluj</Button>
            <Button variant="danger" loading={busy} onClick={doClose}>
              Zamknij po rynkowej
            </Button>
          </>
        }
      >
        <p className="text-muted">Pozycja zostanie sprzedana po cenie rynkowej (symulacja paper).</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-line bg-panel px-3 py-2">
            <div className="text-[11px] text-muted">Wartość wejścia</div>
            <div className="num font-semibold">{fmtUsd(p.sizeUsd)}</div>
          </div>
          <div className="rounded-lg border border-line bg-panel px-3 py-2">
            <div className="text-[11px] text-muted">Szacowany PnL</div>
            <div className={cx('num font-semibold', pnlColor(pnl))}>
              {fmtUsd(pnl, { sign: true })} ({fmtPct(p.pnlPct)})
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}

function TokenCell({ p }: { p: { symbol: string; name: string; imageUrl?: string; chain: Chain } }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TokenIcon src={p.imageUrl} symbol={p.symbol} />
      <div className="min-w-0">
        <div className="truncate font-semibold">{p.symbol}</div>
        <div className="truncate text-[11px] text-dim">{p.name}</div>
      </div>
    </div>
  );
}

const th = 'px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-dim whitespace-nowrap';
const td = 'px-3 py-2 whitespace-nowrap';

export function OpenPositions({ positions, loaded, onSelect }: { positions: Position[]; loaded: boolean; onSelect?: SelectToken }) {
  const now = useNow(5000);
  if (!loaded) return <SkeletonRows rows={3} className="p-3" />;
  if (positions.length === 0)
    return <p className="px-4 py-10 text-center text-[12px] text-muted">Brak otwartych pozycji – bot czeka na okazję spełniającą filtry.</p>;
  const sorted = [...positions].sort((a, b) => b.openedAt - a.openedAt);
  return (
    <>
      {/* desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-[12.5px]">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Token</th>
              <th className={th}>Sieć</th>
              <th className={cx(th, 'text-right')}>Wejście</th>
              <th className={cx(th, 'text-right')}>Aktualna</th>
              <th className={cx(th, 'text-right')}>PnL</th>
              <th className={cx(th, 'text-right')}>Wielkość</th>
              <th className={cx(th, 'text-right')}>SL</th>
              <th className={th}>Take profit</th>
              <th className={cx(th, 'text-right')}>Wiek</th>
              <th className={th}></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {sorted.map((p) => (
              <tr
                key={p.id}
                className="cursor-pointer transition-colors animate-slide-in hover:bg-panel-2/70"
                onClick={() => onSelect?.({ chain: p.chain, address: p.address })}
              >
                <td className={cx(td, 'max-w-[200px]')}>
                  <TokenCell p={p} />
                </td>
                <td className={td}>
                  <ChainBadge chain={p.chain} />
                </td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtPrice(p.entryPrice)}</td>
                <td className={cx(td, 'num text-right')}>
                  <Flash value={p.currentPrice}>{fmtPrice(p.currentPrice)}</Flash>
                </td>
                <td className={cx(td, 'text-right')}>
                  <Pnl usd={totalPnl(p)} pct={p.pnlPct} className="items-end" />
                </td>
                <td className={cx(td, 'num text-right')}>{fmtUsd(p.sizeUsd)}</td>
                <td className={cx(td, 'num text-right')}>
                  <span className="text-down/90">{fmtPrice(p.stopLossPrice)}</span>
                  {p.trailingActive && (
                    <div>
                      <Badge tone="accent">trailing</Badge>
                    </div>
                  )}
                </td>
                <td className={cx(td, 'min-w-[120px]')}>
                  <TpProgress p={p} />
                </td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtAge(p.openedAt, now)}</td>
                <td className={cx(td, 'text-right')}>
                  <ClosePositionButton p={p} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* mobile cards */}
      <ul className="divide-y divide-line md:hidden">
        {sorted.map((p) => (
          <li key={p.id} className="p-3 animate-slide-in" onClick={() => onSelect?.({ chain: p.chain, address: p.address })}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <TokenCell p={p} />
                <ChainBadge chain={p.chain} />
              </div>
              <Pnl usd={totalPnl(p)} pct={p.pnlPct} className="items-end text-right" />
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-x-3 gap-y-1.5 text-[12px]">
              <Kv k="Wejście" v={fmtPrice(p.entryPrice)} />
              <Kv k="Aktualna" v={<Flash value={p.currentPrice}>{fmtPrice(p.currentPrice)}</Flash>} />
              <Kv k="Wielkość" v={fmtUsd(p.sizeUsd)} />
              <Kv k={p.trailingActive ? 'SL (trailing)' : 'SL'} v={<span className="text-down/90">{fmtPrice(p.stopLossPrice)}</span>} />
              <Kv k="Wiek" v={fmtAge(p.openedAt, now)} />
              <Kv k="Opłaty" v={fmtUsd(p.feesUsd)} />
            </div>
            {p.entryReason && (
              <p className="mt-2 line-clamp-2 break-words text-[11.5px] text-muted">
                {p.bot1Score !== undefined && <Badge tone="accent" className="mr-1">BOT 1 {p.bot1Score}/100</Badge>}
                {p.entryReason.replace(/^BOT 1: ocena \d+\/100 • /, '')}
              </p>
            )}
            <div className="mt-2.5 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <TpProgress p={p} />
              </div>
              <ClosePositionButton p={p} size="md" />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Kv({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[11px] text-dim">{k}</div>
      <div className="num truncate">{v}</div>
    </div>
  );
}

export function SideBadge({ side }: { side: Trade['side'] }) {
  return side === 'buy' ? <Badge tone="up">KUPNO</Badge> : <Badge tone="down">SPRZEDAŻ</Badge>;
}

export function TradesTable({
  trades,
  loaded,
  showReason = false,
  onSelect,
  emptyText = 'Brak transakcji – bot jeszcze nic nie kupił.',
}: {
  trades: Trade[];
  loaded: boolean;
  showReason?: boolean;
  onSelect?: SelectToken;
  emptyText?: string;
}) {
  if (!loaded) return <SkeletonRows rows={4} className="p-3" />;
  if (trades.length === 0) return <p className="px-4 py-10 text-center text-[12px] text-muted">{emptyText}</p>;
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-[12.5px]">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Czas</th>
              <th className={th}>Token</th>
              <th className={th}>Strona</th>
              <th className={cx(th, 'text-right')}>Cena</th>
              <th className={cx(th, 'text-right')}>Wartość</th>
              <th className={cx(th, 'text-right')}>Opłata</th>
              <th className={cx(th, 'text-right')}>Poślizg</th>
              <th className={cx(th, 'text-right')}>PnL</th>
              {showReason && <th className={th}>Powód</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {trades.map((t) => (
              <tr key={t.id} className="cursor-pointer animate-slide-in hover:bg-panel-2/70" onClick={() => onSelect?.({ chain: t.chain, address: t.address })}>
                <td className={cx(td, 'num text-muted')}>{fmtDateTime(t.time)}</td>
                <td className={td}>
                  <span className="flex items-center gap-1.5">
                    <span className="font-semibold">{t.symbol}</span>
                    <ChainBadge chain={t.chain} />
                  </span>
                </td>
                <td className={td}>
                  <SideBadge side={t.side} />
                </td>
                <td className={cx(td, 'num text-right')}>{fmtPrice(t.price)}</td>
                <td className={cx(td, 'num text-right')}>{fmtUsd(t.usdValue)}</td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtUsd(t.feeUsd)}</td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtPct(t.slippagePct, { sign: false, decimals: 2 })}</td>
                <td className={cx(td, 'num text-right', pnlColor(t.pnlUsd))}>{t.pnlUsd === undefined ? '—' : fmtUsd(t.pnlUsd, { sign: true })}</td>
                {showReason && (
                  <td className="max-w-[420px] px-3 py-2 text-[12px] text-muted">
                    <span className="line-clamp-2">{t.reason}</span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {trades.map((t) => (
          <li key={t.id} className="p-3 animate-slide-in" onClick={() => onSelect?.({ chain: t.chain, address: t.address })}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <SideBadge side={t.side} />
                <span className="truncate font-semibold">{t.symbol}</span>
                <ChainBadge chain={t.chain} />
              </span>
              <span className={cx('num shrink-0', pnlColor(t.pnlUsd))}>{t.pnlUsd === undefined ? fmtUsd(t.usdValue) : fmtUsd(t.pnlUsd, { sign: true })}</span>
            </div>
            <div className="num mt-1 flex justify-between gap-2 text-[11px] text-dim">
              <span>{fmtDateTime(t.time)}</span>
              <span>
                {fmtPrice(t.price)} · {fmtUsd(t.usdValue)} · opł. {fmtUsd(t.feeUsd)}
              </span>
            </div>
            {showReason && t.reason && <p className="mt-1 break-words text-[12px] text-muted">{t.reason}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}
