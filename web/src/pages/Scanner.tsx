import { useDeferredValue, useMemo, useState } from 'react';
import { Radar, Search, Users } from 'lucide-react';
import { CHAINS, type Chain, type TokenRow, type TokenStatus } from '../types';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { useNow, usePoll } from '../lib/hooks';
import { CHAIN_SHORT, fmtAge, fmtCompact, fmtPrice, fmtUsdCompact, tokenKey } from '../lib/format';
import {
  Badge,
  Card,
  ChainBadge,
  cx,
  Empty,
  ErrorNote,
  Flash,
  inputCls,
  PageHeader,
  PctText,
  ScoreBadge,
  Segmented,
  SkeletonRows,
  StatusBadge,
  STATUS_LABEL,
  TokenIcon,
} from '../components/ui';
import { TokenDrawer, TokenLinks } from '../components/token/TokenDetail';

type ChainFilter = Chain | 'all';
type StatusFilter = TokenStatus | 'all';
const MAX_ROWS = 250;

const th = 'px-2 py-2 text-[11px] font-medium uppercase tracking-wider text-dim whitespace-nowrap first:pl-3 last:pr-3';
const td = 'px-2 py-1.5 whitespace-nowrap first:pl-3 last:pr-3';

function BuySell({ b, s }: { b?: number; s?: number }) {
  if (b === undefined && s === undefined) return <span className="text-dim">—</span>;
  const total = (b ?? 0) + (s ?? 0);
  const pct = total ? ((b ?? 0) / total) * 100 : 50;
  return (
    <span className="inline-flex w-[72px] flex-col gap-0.5">
      <span className="num flex justify-between text-[11px]">
        <span className="text-up">{fmtCompact(b)}</span>
        <span className="text-down">{fmtCompact(s)}</span>
      </span>
      <span className="flex h-1 overflow-hidden rounded-full bg-down/70">
        <span className="h-full bg-up" style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

function SmartCount({ n }: { n: number }) {
  if (!n) return <span className="text-dim">—</span>;
  return (
    <Badge tone="accent" title="Zakupy portfeli smart money">
      <Users size={11} />
      <span className="num">{n}</span>
    </Badge>
  );
}

function ScannerTable({ rows, onSelect, now }: { rows: TokenRow[]; onSelect: (t: TokenRow) => void; now: number }) {
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 z-10 border-b border-line bg-panel">
          <tr>
            <th className={cx(th, 'text-left')}>Token</th>
            <th className={cx(th, 'text-right')}>Wiek</th>
            <th className={cx(th, 'text-right')}>Cena</th>
            <th className={cx(th, 'text-right')}>MC</th>
            <th className={cx(th, 'text-right')}>Płynność</th>
            <th className={cx(th, 'text-right')}>Vol 5m / 1h</th>
            <th className={cx(th, 'text-right')}>Zm. 5m / 1h</th>
            <th className={cx(th, 'text-left')}>B/S 5m</th>
            <th className={cx(th, 'text-center')}>Sec</th>
            <th className={cx(th, 'text-center')}>AI</th>
            <th className={cx(th, 'text-left')}>Status</th>
            <th className={cx(th, 'text-center')}>Smart</th>
            <th className={cx(th, 'text-left')}>Linki</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((t) => (
            <tr key={tokenKey(t)} onClick={() => onSelect(t)} className="cursor-pointer transition-colors animate-slide-in hover:bg-panel-2/70">
              <td className={cx(td, 'max-w-[220px]')}>
                <div className="flex min-w-0 items-center gap-2">
                  <TokenIcon src={t.imageUrl} symbol={t.symbol} size={26} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{t.symbol}</span>
                      <ChainBadge chain={t.chain} />
                    </div>
                    <div className="truncate text-[11px] text-dim">{t.name}</div>
                  </div>
                </div>
              </td>
              <td className={cx(td, 'num text-right text-muted')}>{fmtAge(t.pairCreatedAt ?? t.firstSeen, now)}</td>
              <td className={cx(td, 'num text-right')}>
                <Flash value={t.priceUsd}>{fmtPrice(t.priceUsd)}</Flash>
              </td>
              <td className={cx(td, 'num text-right')}>{fmtUsdCompact(t.marketCap)}</td>
              <td className={cx(td, 'num text-right')}>{fmtUsdCompact(t.liquidityUsd)}</td>
              <td className={cx(td, 'num text-right')}>
                {fmtUsdCompact(t.volume5m)} <span className="text-dim">/</span> {fmtUsdCompact(t.volume1h)}
              </td>
              <td className={cx(td, 'text-right')}>
                <PctText v={t.priceChange5m} /> <span className="text-dim">/</span> <PctText v={t.priceChange1h} />
              </td>
              <td className={td}>
                <BuySell b={t.buys5m} s={t.sells5m} />
              </td>
              <td className={cx(td, 'text-center')}>
                <ScoreBadge score={t.securityScore} title="Security score (100 = najbezpieczniej)" />
              </td>
              <td className={cx(td, 'text-center')}>
                <ScoreBadge score={t.aiScore} title="AI score" />
              </td>
              <td className={td}>
                <StatusBadge status={t.status} reason={t.rejectReason} />
              </td>
              <td className={cx(td, 'text-center')}>
                <SmartCount n={t.smartMoneyBuys} />
              </td>
              <td className={cx(td, 'py-0')}>
                <TokenLinks token={{ ...t, website: undefined, telegram: undefined }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScannerCards({ rows, onSelect, now }: { rows: TokenRow[]; onSelect: (t: TokenRow) => void; now: number }) {
  return (
    <ul className="divide-y divide-line md:hidden">
      {rows.map((t) => (
        <li key={tokenKey(t)} onClick={() => onSelect(t)} className="cursor-pointer px-3 py-2.5 animate-slide-in active:bg-panel-2">
          <div className="flex items-center gap-2.5">
            <TokenIcon src={t.imageUrl} symbol={t.symbol} size={34} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold">{t.symbol}</span>
                <ChainBadge chain={t.chain} />
                <span className="num text-[11px] text-dim">{fmtAge(t.pairCreatedAt ?? t.firstSeen, now)}</span>
              </div>
              <div className="num flex flex-wrap gap-x-2 text-[11px] text-muted">
                <span>MC {fmtUsdCompact(t.marketCap)}</span>
                <span>Liq {fmtUsdCompact(t.liquidityUsd)}</span>
                <span>V1h {fmtUsdCompact(t.volume1h)}</span>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="num text-[13px]">
                <Flash value={t.priceUsd}>{fmtPrice(t.priceUsd)}</Flash>
              </div>
              <div className="text-[11px]">
                <PctText v={t.priceChange5m} /> · <PctText v={t.priceChange1h} />
              </div>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <StatusBadge status={t.status} reason={t.rejectReason} />
            <span className="text-[11px] text-dim">Sec</span>
            <ScoreBadge score={t.securityScore} />
            <span className="text-[11px] text-dim">AI</span>
            <ScoreBadge score={t.aiScore} />
            <SmartCount n={t.smartMoneyBuys} />
            <span className="ml-auto">
              <TokenLinks token={{ ...t, website: undefined, telegram: undefined }} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function Scanner() {
  const tokens = useStore((s) => s.tokens);
  const loaded = useStore((s) => s.tokensLoaded);
  const setTokens = useStore((s) => s.setTokens);
  const conn = useStore((s) => s.conn);
  const [chain, setChain] = useState<ChainFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim().toLowerCase());
  const [sel, setSel] = useState<TokenRow | null>(null);
  const now = useNow(5000);

  const { error, reload } = usePoll(() => api.tokens('live', { limit: 200 }), 30000, [], setTokens);

  const all = useMemo(() => Object.values(tokens).sort((a, b) => b.firstSeen - a.firstSeen), [tokens]);
  const rows = useMemo(
    () =>
      all
        .filter((t) => chain === 'all' || t.chain === chain)
        .filter((t) => status === 'all' || t.status === status)
        .filter((t) => !query || t.symbol.toLowerCase().includes(query) || t.name.toLowerCase().includes(query) || t.address.toLowerCase() === query)
        .slice(0, MAX_ROWS),
    [all, chain, status, query],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const t of all) c[t.status] = (c[t.status] ?? 0) + 1;
    return c;
  }, [all]);

  const target = useMemo(() => (sel ? { chain: sel.chain, address: sel.address, fallback: sel } : null), [sel]);

  return (
    <div>
      <PageHeader
        title="Skaner live"
        subtitle={
          <span>
            {conn === 'open' && <span className="mr-1.5 inline-block size-1.5 animate-pulse-dot rounded-full bg-up align-middle" />}
            Nowe tokeny w czasie rzeczywistym · {all.length} w pamięci · kup. {counts.bought ?? 0} · obs. {counts.watch ?? 0} · odrz. {counts.rejected ?? 0}
          </span>
        }
      />
      <ErrorNote error={error} onRetry={reload} />
      <Card bodyClass="p-0">
        <div className="flex flex-col gap-2 border-b border-line p-2 sm:p-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1 lg:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Szukaj symbolu, nazwy, adresu…"
              className={cx(inputCls, 'pl-9')}
              aria-label="Szukaj tokena"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="no-scrollbar -mx-2 overflow-x-auto px-2 sm:mx-0 sm:px-0">
              <Segmented
                size="sm"
                value={chain}
                onChange={setChain}
                className="shrink-0"
                options={[{ value: 'all' as ChainFilter, label: 'Wszystkie' }, ...CHAINS.map((c) => ({ value: c as ChainFilter, label: CHAIN_SHORT[c] }))]}
              />
            </div>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              aria-label="Filtr statusu"
              className={cx(inputCls, 'sm:w-48')}
            >
              <option value="all">Każdy status</option>
              {(Object.keys(STATUS_LABEL) as TokenStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]} ({counts[s] ?? 0})
                </option>
              ))}
            </select>
          </div>
        </div>
        {!loaded && !error ? (
          <SkeletonRows rows={10} className="p-3" />
        ) : rows.length === 0 ? (
          all.length === 0 ? (
            <Empty icon={<Radar size={18} />} title="Brak danych – bot jeszcze nie znalazł tokenów" hint="Nowe tokeny pojawią się tutaj automatycznie, gdy skaner je wykryje." />
          ) : (
            <Empty title="Żaden token nie pasuje do filtrów" hint="Zmień sieć, status lub wyszukiwaną frazę." />
          )
        ) : (
          <>
            <ScannerTable rows={rows} onSelect={setSel} now={now} />
            <ScannerCards rows={rows} onSelect={setSel} now={now} />
          </>
        )}
      </Card>
      <TokenDrawer target={target} onClose={() => setSel(null)} />
    </div>
  );
}
