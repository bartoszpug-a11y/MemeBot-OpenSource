import { useDeferredValue, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { CHAINS, type Chain, type Position, type Trade } from '../types';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { usePoll } from '../lib/hooks';
import { downloadCsv, iso, toCsv } from '../lib/csv';
import { CHAIN_SHORT, fmtDateTime, fmtDuration, fmtPct, fmtPrice, fmtRatio, fmtUsd, pnlColor } from '../lib/format';
import { Button, Card, ChainBadge, cx, Empty, ErrorNote, inputCls, PageHeader, Pnl, Segmented, SkeletonRows, Stat, TokenIcon } from '../components/ui';
import { TradesTable, totalPnl } from '../components/trading';
import { TokenDrawer } from '../components/token/TokenDetail';

type Tab = 'positions' | 'trades';
type ChainFilter = Chain | 'all';
type Outcome = 'all' | 'win' | 'loss';
type Side = 'all' | 'buy' | 'sell';

const th = 'px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-dim whitespace-nowrap';
const td = 'px-3 py-2 whitespace-nowrap';

function ClosedTable({ rows, onSelect }: { rows: Position[]; onSelect: (p: Position) => void }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-[12.5px]">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Token</th>
              <th className={th}>Otwarcie</th>
              <th className={cx(th, 'text-right')}>Czas</th>
              <th className={cx(th, 'text-right')}>Wielkość</th>
              <th className={cx(th, 'text-right')}>Wejście</th>
              <th className={cx(th, 'text-right')}>Wyjście</th>
              <th className={cx(th, 'text-right')}>PnL</th>
              <th className={cx(th, 'text-right')}>Opłaty</th>
              <th className={th}>Powód wyjścia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {rows.map((p) => (
              <tr key={p.id} onClick={() => onSelect(p)} className="cursor-pointer hover:bg-panel-2/70">
                <td className={td}>
                  <div className="flex items-center gap-2">
                    <TokenIcon src={p.imageUrl} symbol={p.symbol} size={24} />
                    <span className="font-semibold">{p.symbol}</span>
                    <ChainBadge chain={p.chain} />
                  </div>
                </td>
                <td className={cx(td, 'num text-muted')}>{fmtDateTime(p.openedAt)}</td>
                <td className={cx(td, 'num text-right text-muted')}>{p.closedAt ? fmtDuration((p.closedAt - p.openedAt) / 1000) : '—'}</td>
                <td className={cx(td, 'num text-right')}>{fmtUsd(p.sizeUsd)}</td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtPrice(p.entryPrice)}</td>
                <td className={cx(td, 'num text-right')}>{fmtPrice(p.currentPrice)}</td>
                <td className={cx(td, 'text-right')}>
                  <Pnl usd={totalPnl(p)} pct={p.pnlPct} className="items-end" />
                </td>
                <td className={cx(td, 'num text-right text-muted')}>{fmtUsd(p.feesUsd)}</td>
                <td className="max-w-[280px] px-3 py-2 text-[12px] text-muted">
                  <span className="line-clamp-2">{p.exitReason ?? '—'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {rows.map((p) => (
          <li key={p.id} onClick={() => onSelect(p)} className="p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <TokenIcon src={p.imageUrl} symbol={p.symbol} size={30} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold">{p.symbol}</span>
                    <ChainBadge chain={p.chain} />
                  </div>
                  <div className="num text-[11px] text-dim">
                    {fmtDateTime(p.openedAt)} · {p.closedAt ? fmtDuration((p.closedAt - p.openedAt) / 1000) : '—'}
                  </div>
                </div>
              </div>
              <Pnl usd={totalPnl(p)} pct={p.pnlPct} className="items-end text-right" />
            </div>
            <div className="num mt-1.5 text-[11px] text-muted">
              {fmtUsd(p.sizeUsd)} · {fmtPrice(p.entryPrice)} → {fmtPrice(p.currentPrice)} · opł. {fmtUsd(p.feesUsd)}
            </div>
            {p.entryReason && (
              <p className="mt-1 line-clamp-3 break-words text-[12px] text-muted">
                <span className="text-dim">Wejście: </span>
                {p.entryReason}
              </p>
            )}
            {p.exitReason && (
              <p className="mt-1 break-words text-[12px] text-muted">
                <span className="text-dim">Wyjście: </span>
                {p.exitReason}
              </p>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export default function History() {
  const primary = useStore((s) => s.primary);
  const closedTick = useStore((s) => s.closedTick);
  const [tab, setTab] = useState<Tab>('positions');
  const [chain, setChain] = useState<ChainFilter>('all');
  const [outcome, setOutcome] = useState<Outcome>('all');
  const [side, setSide] = useState<Side>('all');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim().toLowerCase());
  const [sel, setSel] = useState<{ chain: Chain; address: string } | null>(null);

  const pos = usePoll(() => api.positions('closed', { strategy: primary ?? undefined, limit: 1000 }), 60000, [primary, closedTick]);
  const tr = usePoll(() => api.trades({ strategy: primary ?? undefined, limit: 1000 }), 60000, [primary, closedTick]);

  const match = (x: { symbol: string; address: string; chain: Chain }) =>
    (chain === 'all' || x.chain === chain) && (!query || x.symbol.toLowerCase().includes(query) || x.address.toLowerCase() === query);

  const positions = useMemo(
    () =>
      (pos.data ?? [])
        .filter(match)
        .filter((p) => outcome === 'all' || (outcome === 'win' ? totalPnl(p) > 0 : totalPnl(p) <= 0))
        .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pos.data, chain, query, outcome],
  );
  const trades = useMemo(
    () => (tr.data ?? []).filter(match).filter((t) => side === 'all' || t.side === side).sort((a, b) => b.time - a.time),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tr.data, chain, query, side],
  );

  const stats = useMemo(() => {
    const pnl = positions.reduce((a, p) => a + totalPnl(p), 0);
    const wins = positions.filter((p) => totalPnl(p) > 0).length;
    const fees = positions.reduce((a, p) => a + p.feesUsd, 0);
    const best = positions.reduce<Position | null>((a, p) => (!a || p.pnlPct > a.pnlPct ? p : a), null);
    return { pnl, wins, fees, best, winRate: positions.length ? wins / positions.length : 0 };
  }, [positions]);

  const exportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    if (tab === 'positions') {
      downloadCsv(
        `pozycje-${stamp}.csv`,
        toCsv(positions, [
          { header: 'id', get: (p) => p.id },
          { header: 'strategy', get: (p) => p.strategy },
          { header: 'chain', get: (p) => p.chain },
          { header: 'symbol', get: (p) => p.symbol },
          { header: 'address', get: (p) => p.address },
          { header: 'opened_at', get: (p) => iso(p.openedAt) },
          { header: 'closed_at', get: (p) => iso(p.closedAt) },
          { header: 'size_usd', get: (p) => p.sizeUsd },
          { header: 'entry_price', get: (p) => p.entryPrice },
          { header: 'exit_price', get: (p) => p.currentPrice },
          { header: 'realized_pnl_usd', get: (p) => p.realizedPnlUsd },
          { header: 'pnl_pct', get: (p) => p.pnlPct },
          { header: 'fees_usd', get: (p) => p.feesUsd },
          { header: 'security_score', get: (p) => p.securityScore },
          { header: 'ai_score', get: (p) => p.aiScore },
          { header: 'entry_reason', get: (p) => p.entryReason },
          { header: 'exit_reason', get: (p) => p.exitReason },
        ]),
      );
    } else {
      downloadCsv(
        `transakcje-${stamp}.csv`,
        toCsv<Trade>(trades, [
          { header: 'id', get: (t) => t.id },
          { header: 'position_id', get: (t) => t.positionId },
          { header: 'strategy', get: (t) => t.strategy },
          { header: 'time', get: (t) => iso(t.time) },
          { header: 'chain', get: (t) => t.chain },
          { header: 'symbol', get: (t) => t.symbol },
          { header: 'address', get: (t) => t.address },
          { header: 'side', get: (t) => t.side },
          { header: 'price', get: (t) => t.price },
          { header: 'usd_value', get: (t) => t.usdValue },
          { header: 'token_amount', get: (t) => t.tokenAmount },
          { header: 'fee_usd', get: (t) => t.feeUsd },
          { header: 'slippage_pct', get: (t) => t.slippagePct },
          { header: 'price_impact_pct', get: (t) => t.priceImpactPct },
          { header: 'quote_source', get: (t) => t.quoteSource },
          { header: 'pnl_usd', get: (t) => t.pnlUsd },
          { header: 'reason', get: (t) => t.reason },
        ]),
      );
    }
  };

  const active = tab === 'positions' ? pos : tr;
  const count = tab === 'positions' ? positions.length : trades.length;

  return (
    <div>
      <PageHeader
        title="Historia"
        subtitle="Zamknięte pozycje i wszystkie transakcje (strategia główna)"
        actions={
          <Button onClick={exportCsv} disabled={count === 0}>
            <Download size={15} /> Eksport CSV
          </Button>
        }
      />
      <ErrorNote error={active.error} onRetry={active.reload} />
      {tab === 'positions' && pos.data && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:mb-4 md:grid-cols-4">
          <Stat label="Pozycje (filtr)" value={positions.length} />
          <Stat label="PnL" value={<span className={pnlColor(stats.pnl)}>{fmtUsd(stats.pnl, { sign: true })}</span>} />
          <Stat label="Win rate" value={positions.length ? fmtRatio(stats.winRate) : '—'} sub={`${stats.wins} wygranych`} />
          <Stat label="Najlepsza" value={stats.best ? <span className={pnlColor(stats.best.pnlPct)}>{fmtPct(stats.best.pnlPct)}</span> : '—'} sub={stats.best?.symbol} />
        </div>
      )}
      <Card bodyClass="p-0">
        <div className="flex flex-col gap-2 border-b border-line p-2 sm:p-3 lg:flex-row lg:items-center">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'positions', label: 'Zamknięte pozycje' },
              { value: 'trades', label: 'Transakcje' },
            ]}
          />
          <div className="relative min-w-0 flex-1 lg:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Symbol lub adres…" className={cx(inputCls, 'pl-9')} aria-label="Szukaj" />
          </div>
          <div className="no-scrollbar -mx-2 flex gap-2 overflow-x-auto px-2 sm:mx-0 sm:px-0">
            <Segmented
              size="sm"
              value={chain}
              onChange={setChain}
              className="shrink-0"
              options={[{ value: 'all' as ChainFilter, label: 'Wszystkie' }, ...CHAINS.map((c) => ({ value: c as ChainFilter, label: CHAIN_SHORT[c] }))]}
            />
            {tab === 'positions' ? (
              <Segmented
                size="sm"
                value={outcome}
                onChange={setOutcome}
                className="shrink-0"
                options={[
                  { value: 'all', label: 'Wszystkie' },
                  { value: 'win', label: 'Zysk' },
                  { value: 'loss', label: 'Strata' },
                ]}
              />
            ) : (
              <Segmented
                size="sm"
                value={side}
                onChange={setSide}
                className="shrink-0"
                options={[
                  { value: 'all', label: 'Wszystkie' },
                  { value: 'buy', label: 'Kupno' },
                  { value: 'sell', label: 'Sprzedaż' },
                ]}
              />
            )}
          </div>
        </div>
        {tab === 'positions' ? (
          pos.loading && !pos.data ? (
            <SkeletonRows rows={8} className="p-3" />
          ) : positions.length === 0 ? (
            <Empty title={(pos.data ?? []).length === 0 ? 'Brak zamkniętych pozycji – bot jeszcze nic nie sprzedał' : 'Brak pozycji dla wybranych filtrów'} />
          ) : (
            <ClosedTable rows={positions} onSelect={(p) => setSel({ chain: p.chain, address: p.address })} />
          )
        ) : (
          <TradesTable
            trades={trades}
            loaded={!tr.loading || !!tr.data}
            showReason
            onSelect={setSel}
            emptyText={(tr.data ?? []).length === 0 ? 'Brak transakcji – bot jeszcze nic nie kupił.' : 'Brak transakcji dla wybranych filtrów.'}
          />
        )}
      </Card>
      <TokenDrawer target={sel} onClose={() => setSel(null)} />
    </div>
  );
}
