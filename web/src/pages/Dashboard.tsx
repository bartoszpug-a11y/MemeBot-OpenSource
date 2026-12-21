import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Activity, ArrowRightLeft, OctagonX, Pause, Play, Wallet } from 'lucide-react';
import { api, type EquityRange } from '../lib/api';
import { useStore } from '../lib/store';
import { usePoll, useNow } from '../lib/hooks';
import { fmtDuration, fmtPct, fmtRatio, fmtUsd, pnlColor, timeAgo } from '../lib/format';
import { Button, Card, cx, Empty, Flash, Segmented, Skeleton } from '../components/ui';
import { PaperBadge, StatusPill } from '../components/Layout';
import { OpenPositions, TradesTable } from '../components/trading';
import { TokenDrawer } from '../components/token/TokenDetail';
import { StopConfirmModal, useBotControl } from '../components/control';
import type { Chain } from '../types';

const EquityChart = lazy(() => import('../components/EquityChart'));

function BotControls() {
  const { status, running, busy, start, pause, stop } = useBotControl();
  const [confirm, setConfirm] = useState(false);
  const now = useNow(5000);

  return (
    <div className="mb-3 flex flex-col gap-3 rounded-xl border border-line bg-panel/80 p-3 sm:mb-4 md:flex-row md:items-center md:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={status} />
        <PaperBadge />
        {status ? (
          <span className="text-[12px] text-muted">
            uptime <span className="num text-fg/90">{fmtDuration(status.uptimeSec)}</span>
            <span className="mx-1.5 text-dim">·</span>
            skan {timeAgo(status.lastScanAt, now)}
            <span className="mx-1.5 text-dim">·</span>
            <span className="num text-fg/90">{status.tokensTracked}</span> tokenów
          </span>
        ) : (
          <Skeleton className="h-4 w-48" />
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:flex">
        {running ? (
          <Button variant="outline" onClick={pause} loading={busy === 'pause'} disabled={!status} className="md:min-w-28">
            <Pause size={15} /> Pauza
          </Button>
        ) : (
          <Button variant="success" onClick={start} loading={busy === 'start'} disabled={!status} className="md:min-w-28">
            <Play size={15} /> {status?.killSwitch ? 'Wznów' : 'Start'}
          </Button>
        )}
        <Button variant="danger" size="lg" onClick={() => setConfirm(true)} className="tracking-wide md:h-10">
          <OctagonX size={17} /> AWARYJNY STOP
        </Button>
      </div>
      <StopConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        busy={busy === 'stop'}
        onConfirm={async () => {
          if (await stop()) setConfirm(false);
        }}
      />
    </div>
  );
}

function Kpi({ label, value, sub, tone, flash }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string; flash?: number }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-panel/80 px-3 py-2.5 sm:px-4 sm:py-3">
      <div className="truncate text-[11px] font-medium uppercase tracking-wider text-dim">{label}</div>
      <div className={cx('num mt-1 truncate text-[17px] font-semibold sm:text-[20px]', tone)}>
        {flash !== undefined ? <Flash value={flash}>{value}</Flash> : value}
      </div>
      {sub && <div className="num mt-0.5 truncate text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

function KpiGrid() {
  const p = useStore((s) => s.portfolio);
  if (!p) {
    return (
      <div className="mb-3 grid grid-cols-2 gap-2 sm:mb-4 sm:gap-3 md:grid-cols-4 xl:grid-cols-8">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:mb-4 sm:gap-3 md:grid-cols-4 xl:grid-cols-8">
      <Kpi label="Saldo (equity)" value={fmtUsd(p.equity)} flash={p.equity} sub={`start ${fmtUsd(p.startingCapital)}`} />
      <Kpi label="Gotówka" value={fmtUsd(p.cash)} sub={`w pozycjach ${fmtUsd(p.positionsValue)}`} />
      <Kpi label="PnL całkowity" value={fmtUsd(p.totalPnl, { sign: true })} tone={pnlColor(p.totalPnl)} sub={<span className={pnlColor(p.totalPnlPct)}>{fmtPct(p.totalPnlPct)}</span>} />
      <Kpi label="PnL dziś" value={fmtUsd(p.todayPnl, { sign: true })} tone={pnlColor(p.todayPnl)} sub={`zreal. ${fmtUsd(p.realizedPnl, { sign: true })}`} />
      <Kpi label="Win rate" value={p.wins + p.losses ? fmtRatio(p.winRate) : '—'} sub={`${p.wins}W / ${p.losses}L`} />
      <Kpi label="Otwarte poz." value={p.openPositions} sub={`zamkniętych ${p.closedPositions}`} />
      <Kpi label="Opłaty" value={fmtUsd(p.totalFees)} sub="gas + priority + DEX" />
      <Kpi label="Max drawdown" value={fmtPct(-Math.abs(p.maxDrawdownPct), { sign: false })} tone={p.maxDrawdownPct ? 'text-down' : undefined} sub={`niezreal. ${fmtUsd(p.unrealizedPnl, { sign: true })}`} />
    </div>
  );
}

function EquityCard() {
  const [range, setRange] = useState<EquityRange>('24h');
  const equity = useStore((s) => s.equity);
  const loaded = useStore((s) => s.equityLoaded);
  const portfolio = useStore((s) => s.portfolio);
  const setEquity = useStore((s) => s.setEquity);
  const { error } = usePoll(() => api.equity(range), 60000, [range], setEquity);
  const total = portfolio?.totalPnl;

  return (
    <Card
      title="Equity / PnL"
      icon={<Activity size={15} />}
      actions={
        <Segmented
          size="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: '1h', label: '1h' },
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
            { value: 'all', label: 'Wszystko' },
          ]}
        />
      }
      bodyClass="p-2 sm:p-3"
    >
      <div className="flex items-baseline gap-2 px-1 pb-1">
        <span className="num text-[18px] font-semibold">{fmtUsd(portfolio?.equity)}</span>
        {total !== undefined && <span className={cx('num text-[12px]', pnlColor(total))}>{fmtUsd(total, { sign: true })}</span>}
      </div>
      <div className="h-[220px] sm:h-[280px]">
        {!loaded ? (
          <Skeleton className="h-full w-full" />
        ) : equity.length < 2 ? (
          <Empty title="Brak danych – wykres pojawi się po pierwszych punktach equity" hint={error ?? 'Bot zapisuje punkt equity co minutę.'} />
        ) : (
          <Suspense fallback={<Skeleton className="h-full w-full" />}>
            <EquityChart points={equity} range={range} baseline={portfolio?.startingCapital} />
          </Suspense>
        )}
      </div>
    </Card>
  );
}

export default function Dashboard() {
  const positions = useStore((s) => s.openPositions);
  const openLoaded = useStore((s) => s.openLoaded);
  const trades = useStore((s) => s.trades);
  const tradesLoaded = useStore((s) => s.tradesLoaded);
  const primary = useStore((s) => s.primary);
  const closedTick = useStore((s) => s.closedTick);
  const setOpen = useStore((s) => s.setOpenPositions);
  const setTrades = useStore((s) => s.setTrades);
  const [sel, setSel] = useState<{ chain: Chain; address: string } | null>(null);

  const pos = usePoll(() => api.positions('open', { strategy: primary ?? undefined }), 20000, [primary, closedTick], setOpen);
  const tr = usePoll(() => api.trades({ strategy: primary ?? undefined, limit: 50 }), 30000, [primary], setTrades);

  return (
    <div>
      <BotControls />
      <KpiGrid />
      <div className="mb-3 sm:mb-4">
        <EquityCard />
      </div>
      <Card title={`Otwarte pozycje${openLoaded ? ` (${positions.length})` : ''}`} icon={<Wallet size={15} />} bodyClass="p-0" className="mb-3 sm:mb-4">
        {pos.error && !openLoaded ? <p className="px-4 py-8 text-center text-[12px] text-down">{pos.error}</p> : <OpenPositions positions={positions} loaded={openLoaded} onSelect={setSel} />}
      </Card>
      <Card
        title="Ostatnie transakcje"
        icon={<ArrowRightLeft size={15} />}
        bodyClass="p-0"
        actions={
          <a href="#/history" className="inline-flex min-h-9 items-center text-[12px] text-accent hover:underline">
            Cała historia →
          </a>
        }
      >
        {tr.error && !tradesLoaded ? (
          <p className="px-4 py-8 text-center text-[12px] text-down">{tr.error}</p>
        ) : (
          <TradesTable trades={trades.slice(0, 12)} loaded={tradesLoaded} onSelect={setSel} />
        )}
      </Card>
      <TokenDrawer target={sel} onClose={() => setSel(null)} />
    </div>
  );
}
