import { useMemo, useState } from 'react';
import { Flame, Hash, Rocket, Users } from 'lucide-react';
import { CHAINS, type Chain, type TokenRow } from '../types';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { useNow, usePoll } from '../lib/hooks';
import { CHAIN_SHORT, fmtAge, fmtCompact, fmtPrice, fmtUsdCompact, tokenKey } from '../lib/format';
import { Badge, Card, ChainBadge, Empty, ErrorNote, Flash, PageHeader, PctText, ScoreBadge, Segmented, Skeleton, StatusBadge, TokenIcon } from '../components/ui';
import { TokenDrawer, TokenLinks } from '../components/token/TokenDetail';

type ChainFilter = Chain | 'all';

function TrendCard({ t, rank, onSelect, now }: { t: TokenRow; rank: number; onSelect: () => void; now: number }) {
  const b = t.buys1h ?? 0;
  const s = t.sells1h ?? 0;
  const buyPct = b + s ? (b / (b + s)) * 100 : 50;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect())}
      className="group relative cursor-pointer flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-xl border border-line bg-panel/80 p-3 text-left transition-colors animate-fade-in hover:border-line-2 hover:bg-panel-2/80"
    >
      <span className="num absolute right-3 top-2.5 text-[11px] font-semibold text-dim">#{rank}</span>
      <div className="flex min-w-0 items-center gap-2.5 pr-8">
        <TokenIcon src={t.imageUrl} symbol={t.symbol} size={38} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold">{t.symbol}</span>
            <ChainBadge chain={t.chain} />
          </div>
          <div className="truncate text-[11px] text-dim">
            {t.name} · {fmtAge(t.pairCreatedAt ?? t.firstSeen, now)}
          </div>
        </div>
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="num text-[15px] font-semibold">
          <Flash value={t.priceUsd}>{fmtPrice(t.priceUsd)}</Flash>
        </div>
        <div className="text-right text-[12px]">
          <PctText v={t.priceChange1h} className="text-[14px] font-semibold" />
          <div className="text-[10px] text-dim">1h</div>
        </div>
      </div>
      <div className="num grid grid-cols-3 gap-2 text-[11px]">
        <div>
          <div className="text-dim">MC</div>
          <div>{fmtUsdCompact(t.marketCap)}</div>
        </div>
        <div>
          <div className="text-dim">Vol 1h</div>
          <div>{fmtUsdCompact(t.volume1h)}</div>
        </div>
        <div>
          <div className="text-dim">Płynność</div>
          <div>{fmtUsdCompact(t.liquidityUsd)}</div>
        </div>
      </div>
      <div>
        <div className="num mb-0.5 flex justify-between text-[10px]">
          <span className="text-up">{fmtCompact(b)} kup.</span>
          <span className="text-down">{fmtCompact(s)} sprz.</span>
        </div>
        <div className="flex h-1 overflow-hidden rounded-full bg-down/70">
          <span className="h-full bg-up" style={{ width: `${buyPct}%` }} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={t.status} reason={t.rejectReason} />
        <ScoreBadge score={t.securityScore} title="Security score" />
        <ScoreBadge score={t.aiScore} title="AI score" />
        {t.boosts ? (
          <Badge tone="warn" title="Boosty DexScreener">
            <Rocket size={11} />
            {t.boosts}
          </Badge>
        ) : null}
        {t.smartMoneyBuys > 0 && (
          <Badge tone="accent">
            <Users size={11} />
            {t.smartMoneyBuys}
          </Badge>
        )}
        <span className="ml-auto -mr-1">
          <TokenLinks token={{ ...t, website: undefined, telegram: undefined }} />
        </span>
      </div>
    </div>
  );
}

function Narratives() {
  const { data, error, loading } = usePoll(() => api.narratives(), 60000);
  const max = Math.max(1, ...(data ?? []).map((n) => n.volume1h));
  return (
    <Card title="Narracje" icon={<Hash size={15} />} bodyClass="p-0">
      {loading && !data ? (
        <div className="space-y-2 p-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : error && !data ? (
        <p className="p-4 text-[12px] text-down">{error}</p>
      ) : !data || data.length === 0 ? (
        <Empty title="Brak danych – nie wykryto jeszcze narracji" hint="Narracje są wyliczane z nazw i opisów trendujących tokenów." />
      ) : (
        <ul className="divide-y divide-line">
          {data.map((n) => (
            <li key={n.keyword} className="px-3 py-2.5 animate-fade-in sm:px-4">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-semibold">#{n.keyword}</span>
                <PctText v={n.avgChange1h} className="text-[12px]" />
              </div>
              <div className="num mt-0.5 flex justify-between text-[11px] text-muted">
                <span>{n.count} tokenów</span>
                <span>vol 1h {fmtUsdCompact(n.volume1h)}</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-panel-3">
                <div className="h-full rounded-full bg-gradient-to-r from-accent to-up" style={{ width: `${(n.volume1h / max) * 100}%` }} />
              </div>
              {n.tokens.length > 0 && <p className="mt-1 truncate text-[11px] text-dim">{n.tokens.slice(0, 8).join(' · ')}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Trending() {
  const live = useStore((s) => s.tokens);
  const [chain, setChain] = useState<ChainFilter>('all');
  const [sel, setSel] = useState<TokenRow | null>(null);
  const now = useNow(10000);
  const { data, error, loading, reload } = usePoll(() => api.tokens('trending', { limit: 60, chain: chain === 'all' ? undefined : chain }), 30000, [chain]);

  // overlay live WS updates on top of the REST snapshot (order stays from the server)
  const rows = useMemo(() => (data ?? []).map((t) => live[tokenKey(t)] ?? t), [data, live]);
  const target = useMemo(() => (sel ? { chain: sel.chain, address: sel.address, fallback: sel } : null), [sel]);

  return (
    <div>
      <PageHeader
        title="Trendy"
        subtitle="Ranking momentum: wolumen 1h, zmiana ceny 1h, boosty"
        actions={
          <Segmented
            size="sm"
            value={chain}
            onChange={setChain}
            options={[{ value: 'all' as ChainFilter, label: 'Wszystkie' }, ...CHAINS.map((c) => ({ value: c as ChainFilter, label: CHAIN_SHORT[c] }))]}
          />
        }
      />
      <ErrorNote error={error} onRetry={reload} />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px] sm:gap-4">
        <div className="min-w-0">
          {loading && !data ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-[230px] rounded-xl" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <Card>
              <Empty icon={<Flame size={18} />} title="Brak danych – bot jeszcze nie znalazł trendujących tokenów" />
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((t, i) => (
                <TrendCard key={tokenKey(t)} t={t} rank={i + 1} now={now} onSelect={() => setSel(t)} />
              ))}
            </div>
          )}
        </div>
        <div className="min-w-0">
          <div className="lg:sticky lg:top-4">
            <Narratives />
          </div>
        </div>
      </div>
      <TokenDrawer target={target} onClose={() => setSel(null)} />
    </div>
  );
}
