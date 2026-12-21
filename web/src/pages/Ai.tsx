import { useMemo, useState, type ReactNode } from 'react';
import { BrainCircuit, Crown, Lightbulb, ListChecks, Trophy } from 'lucide-react';
import type { InsightBucket, StrategyInfo } from '../types';
import { api, errMsg } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { usePoll } from '../lib/hooks';
import { fmtPct, fmtRatio, fmtUsd, pnlColor } from '../lib/format';
import { Badge, Bar, Button, Card, cx, Empty, ErrorNote, PageHeader, Segmented, SkeletonRows } from '../components/ui';
import { TradesTable } from '../components/trading';
import { TokenDrawer } from '../components/token/TokenDetail';
import type { Chain } from '../types';

const DIM_LABEL: Record<string, string> = {
  security: 'Security score',
  aiScore: 'AI score',
  source: 'Źródło sygnału',
  size: 'Wielkość pozycji',
  exitReason: 'Powód wyjścia',
  hour: 'Godzina (UTC)',
};

function BucketTable({ rows }: { rows: InsightBucket[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-[11px] uppercase tracking-wider text-dim">
            <th className="py-1.5 pr-2 text-left font-medium">Zakres</th>
            <th className="px-2 py-1.5 text-right font-medium">Trans.</th>
            <th className="px-2 py-1.5 text-left font-medium">Win rate</th>
            <th className="px-2 py-1.5 text-right font-medium">Śr. PnL</th>
            <th className="py-1.5 pl-2 text-right font-medium">PnL $</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((b) => (
            <tr key={b.label}>
              <td className="max-w-[160px] truncate py-1.5 pr-2 font-medium">{b.label}</td>
              <td className="num px-2 py-1.5 text-right text-muted">{b.trades}</td>
              <td className="px-2 py-1.5">
                <div className="flex min-w-[90px] items-center gap-2">
                  <Bar value={b.winRate * 100} tone={b.winRate >= 0.5 ? 'up' : b.winRate >= 0.35 ? 'warn' : 'down'} className="w-14" />
                  <span className="num text-[11px]">{fmtRatio(b.winRate)}</span>
                </div>
              </td>
              <td className={cx('num px-2 py-1.5 text-right', pnlColor(b.avgPnlPct))}>{fmtPct(b.avgPnlPct)}</td>
              <td className={cx('num py-1.5 pl-2 text-right', pnlColor(b.pnlUsd))}>{fmtUsd(b.pnlUsd, { sign: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InsightsSection() {
  const { data, error, loading, reload } = usePoll(() => api.insights(), 60000);
  const groups = useMemo(() => {
    const m = new Map<string, InsightBucket[]>();
    for (const b of data?.buckets ?? []) {
      const arr = m.get(b.dimension) ?? [];
      arr.push(b);
      m.set(b.dimension, arr);
    }
    return [...m.entries()];
  }, [data]);

  return (
    <div className="space-y-3 sm:space-y-4">
      <ErrorNote error={error} onRetry={reload} />
      <Card title="Rekomendacje" icon={<Lightbulb size={15} />} actions={data && <span className="text-[11px] text-muted">na podstawie {data.totalClosed} zamkniętych pozycji</span>}>
        {loading && !data ? (
          <SkeletonRows rows={3} />
        ) : !data || data.recommendations.length === 0 ? (
          <p className="text-[12px] text-muted">Za mało zamkniętych transakcji, by wyciągnąć wnioski. Rekomendacje pojawią się, gdy bot zamknie więcej pozycji.</p>
        ) : (
          <ul className="space-y-2">
            {data.recommendations.map((r, i) => (
              <li key={i} className="flex gap-2.5 rounded-lg border border-accent/20 bg-accent-soft/15 px-3 py-2 text-[13px] animate-fade-in">
                <Lightbulb size={15} className="mt-0.5 shrink-0 text-accent" />
                <span className="min-w-0 break-words">{r}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {loading && !data ? (
        <SkeletonRows rows={6} />
      ) : groups.length === 0 ? (
        <Card>
          <Empty title="Brak danych – statystyki pojawią się po pierwszych zamkniętych pozycjach" />
        </Card>
      ) : (
        <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
          {groups.map(([dim, rows]) => (
            <Card key={dim} title={DIM_LABEL[dim] ?? dim} bodyClass="px-3 py-2 sm:px-4">
              <BucketTable rows={rows} />
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function StrategyCard({ s, best, onPrimary, busy }: { s: StrategyInfo; best: boolean; onPrimary: () => void; busy: boolean }) {
  const p = s.summary;
  return (
    <div className={cx('flex min-w-0 flex-col rounded-xl border bg-panel/80 p-3 sm:p-4', s.isPrimary ? 'border-accent/50 shadow-[0_0_0_1px_rgba(124,140,255,.25)]' : 'border-line')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-[14px] font-semibold">{s.name}</h3>
            {s.isPrimary && (
              <Badge tone="accent">
                <Crown size={11} /> główna
              </Badge>
            )}
            {best && (
              <Badge tone="up">
                <Trophy size={11} /> najlepsza
              </Badge>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{s.description}</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-[12px]">
        <Metric k="Equity" v={fmtUsd(p.equity)} />
        <Metric k="PnL" v={<span className={pnlColor(p.totalPnl)}>{fmtUsd(p.totalPnl, { sign: true })}</span>} sub={<span className={pnlColor(p.totalPnlPct)}>{fmtPct(p.totalPnlPct)}</span>} />
        <Metric k="Win rate" v={p.wins + p.losses ? fmtRatio(p.winRate) : '—'} sub={`${p.wins}W/${p.losses}L`} />
        <Metric k="Transakcje" v={p.closedPositions} sub={`otwarte ${p.openPositions}`} />
        <Metric k="Drawdown" v={<span className={p.maxDrawdownPct ? 'text-down' : ''}>{fmtPct(-Math.abs(p.maxDrawdownPct), { sign: false })}</span>} />
        <Metric k="Opłaty" v={fmtUsd(p.totalFees)} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1 text-[11px] text-muted">
        <span className="rounded bg-panel-3 px-1.5 py-0.5">sec ≥{s.params.minSecurityScore}</span>
        <span className="rounded bg-panel-3 px-1.5 py-0.5">AI ≥{s.params.minAiScore}</span>
        <span className="rounded bg-panel-3 px-1.5 py-0.5">SL {s.params.stopLossPct}%</span>
        <span className="rounded bg-panel-3 px-1.5 py-0.5">trail {s.params.trailingStopPct}%</span>
        <span className="rounded bg-panel-3 px-1.5 py-0.5">TP {s.params.takeProfits.map((t) => `+${t.pct}%`).join('/') || '—'}</span>
        <span className="rounded bg-panel-3 px-1.5 py-0.5">×{s.params.sizeMultiplier}</span>
        {s.params.requireSmartMoney && <span className="rounded bg-panel-3 px-1.5 py-0.5">wymaga smart money</span>}
      </div>
      <div className="mt-auto pt-3">
        <Button variant={s.isPrimary ? 'ghost' : 'outline'} className="w-full" disabled={s.isPrimary} loading={busy} onClick={onPrimary}>
          {s.isPrimary ? 'Strategia główna' : 'Ustaw jako główną'}
        </Button>
      </div>
    </div>
  );
}

function Metric({ k, v, sub }: { k: string; v: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[11px] text-dim">{k}</div>
      <div className="num truncate font-semibold">{v}</div>
      {sub && <div className="num truncate text-[11px]">{sub}</div>}
    </div>
  );
}

function StrategiesSection() {
  const { data, error, loading, reload, setData } = usePoll(() => api.strategies(), 30000);
  const [busy, setBusy] = useState<string | null>(null);
  const setPortfolio = useStore((s) => s.setPortfolio);

  const bestId = useMemo(() => {
    const list = data ?? [];
    if (list.length < 2) return null;
    return list.reduce((a, b) => (b.summary.totalPnl > a.summary.totalPnl ? b : a)).id;
  }, [data]);

  const makePrimary = async (id: string) => {
    setBusy(id);
    try {
      await api.setPrimary(id);
      setData((d) => (d ? d.map((s) => ({ ...s, isPrimary: s.id === id })) : d));
      toast({ level: 'success', title: 'Zmieniono strategię główną', message: data?.find((s) => s.id === id)?.name });
      api.portfolio().then(setPortfolio).catch(() => {});
      void reload();
    } catch (e) {
      toast({ level: 'error', title: 'Nie udało się zmienić strategii', message: errMsg(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <ErrorNote error={error} onRetry={reload} />
      {loading && !data ? (
        <SkeletonRows rows={4} />
      ) : !data || data.length === 0 ? (
        <Card>
          <Empty title="Brak danych – strategie nie są jeszcze dostępne" />
        </Card>
      ) : (
        <>
          <p className="mb-3 text-[12px] text-muted">Wszystkie strategie handlują równolegle na osobnych wirtualnych portfelach. Strategia główna steruje panelem i powiadomieniami.</p>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
            {data.map((s) => (
              <StrategyCard key={s.id} s={s} best={s.id === bestId} busy={busy === s.id} onPrimary={() => makePrimary(s.id)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function DecisionLog() {
  const primary = useStore((s) => s.primary);
  const [sel, setSel] = useState<{ chain: Chain; address: string } | null>(null);
  const { data, error, loading, reload } = usePoll(() => api.trades({ strategy: primary ?? undefined, limit: 100 }), 30000, [primary]);
  const live = useStore((s) => s.trades);
  const trades = useMemo(() => {
    const m = new Map<string, (typeof live)[number]>();
    for (const t of [...live, ...(data ?? [])]) if (!m.has(t.id)) m.set(t.id, t);
    return [...m.values()].sort((a, b) => b.time - a.time).slice(0, 150);
  }, [live, data]);
  return (
    <>
      <ErrorNote error={error} onRetry={reload} />
      <Card title="Dziennik decyzji" icon={<ListChecks size={15} />} bodyClass="p-0">
        <TradesTable trades={trades} loaded={!loading || !!data} showReason onSelect={setSel} emptyText="Brak decyzji – bot jeszcze nie otworzył żadnej pozycji." />
      </Card>
      <TokenDrawer target={sel} onClose={() => setSel(null)} />
    </>
  );
}

type Tab = 'insights' | 'strategies' | 'log';

export default function Ai() {
  const [tab, setTab] = useState<Tab>('insights');
  return (
    <div>
      <PageHeader
        title="AI i strategie"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <BrainCircuit size={13} /> Wnioski z historii, porównanie strategii i uzasadnienia decyzji
          </span>
        }
      />
      <Segmented
        value={tab}
        onChange={setTab}
        className="mb-3 sm:mb-4"
        options={[
          { value: 'insights', label: 'Wnioski' },
          { value: 'strategies', label: 'Strategie' },
          { value: 'log', label: 'Dziennik decyzji' },
        ]}
      />
      {tab === 'insights' && <InsightsSection />}
      {tab === 'strategies' && <StrategiesSection />}
      {tab === 'log' && <DecisionLog />}
    </div>
  );
}
