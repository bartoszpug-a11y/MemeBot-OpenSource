import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import {
  AlertOctagon,
  Bot,
  CheckCircle2,
  CircleHelp,
  Copy,
  Globe,
  Network,
  Send,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  XCircle,
  Check,
  LineChart,
  Rocket,
  MessageSquare,
} from 'lucide-react';
import type { AiAnalysis, Bot1Eval, CheckStatus, EarlyStats, PriceTick, SecurityReport, TokenDetail, TokenRow } from '../../types';
import { useStore } from '../../lib/store';
import { api, errMsg } from '../../lib/api';
import {
  bubblemapsUrl,
  CHAIN_LABEL,
  dexscreenerUrl,
  explorerAddressUrl,
  fmtAge,
  fmtCompact,
  fmtNum,
  fmtPct,
  fmtPrice,
  fmtRatio,
  fmtUsdCompact,
  shortAddr,
  timeAgo,
  twitterUrl,
} from '../../lib/format';
import { Badge, Bar, ChainBadge, cx, Drawer, Empty, ErrorNote, ExtLink, PctText, scoreTone, Segmented, Skeleton, Stat, StatusBadge, TextLink, TokenIcon, XLogo } from '../ui';

const PriceChart = lazy(() => import('../PriceChart'));
import type { Chain } from '../../types';

/* ---------- small pieces ---------- */

function Section({ title, icon, children, right }: { title: string; icon?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-4 animate-fade-in">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
          {icon}
          {title}
        </h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function CopyAddress({ address, chain }: { address: string; chain: Chain }) {
  const [ok, setOk] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <a href={explorerAddressUrl(chain, address)} target="_blank" rel="noopener noreferrer" className="num text-[12px] text-muted hover:text-fg">
        {shortAddr(address, 5)}
      </a>
      <button
        aria-label="Kopiuj adres"
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard?.writeText(address).then(() => {
            setOk(true);
            window.setTimeout(() => setOk(false), 1200);
          });
        }}
        className="grid size-9 place-items-center rounded-md text-dim hover:bg-panel-3 hover:text-fg md:size-7"
      >
        {ok ? <Check size={13} className="text-up" /> : <Copy size={13} />}
      </button>
    </span>
  );
}

export function TokenLinks({ token, bubbles }: { token: Pick<TokenRow, 'chain' | 'address' | 'pairUrl' | 'twitter' | 'website' | 'telegram'>; bubbles?: string }) {
  return (
    <span className="inline-flex items-center">
      <ExtLink href={token.pairUrl ?? dexscreenerUrl(token.chain, token.address)} title="DexScreener">
        <LineChart size={14} />
      </ExtLink>
      <ExtLink href={twitterUrl(token.twitter)} title="X / Twitter">
        <XLogo size={13} />
      </ExtLink>
      <ExtLink href={token.website} title="Strona WWW">
        <Globe size={14} />
      </ExtLink>
      <ExtLink href={token.telegram} title="Telegram">
        <Send size={14} />
      </ExtLink>
      <ExtLink href={bubbles ?? bubblemapsUrl(token.chain, token.address)} title="Bubblemaps">
        <Network size={14} />
      </ExtLink>
    </span>
  );
}

export function ScoreGauge({ score, label, size = 132 }: { score: number; label?: string; size?: number }) {
  const s = Math.max(0, Math.min(100, score));
  const r = 52;
  const c = Math.PI * r;
  const tone = scoreTone(s);
  const color = tone === 'up' ? 'var(--color-up)' : tone === 'warn' ? 'var(--color-warn)' : 'var(--color-down)';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size * 0.62 }}>
      <svg viewBox="0 0 120 72" className="h-full w-full" aria-label={`Wynik ${Math.round(s)} na 100`}>
        <path d="M8 64 A52 52 0 0 1 112 64" fill="none" stroke="var(--color-panel-3)" strokeWidth="10" strokeLinecap="round" />
        <path
          d="M8 64 A52 52 0 0 1 112 64"
          fill="none"
          stroke={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${(s / 100) * c} ${c}`}
          style={{ transition: 'stroke-dasharray .8s cubic-bezier(.2,.8,.2,1)' }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center leading-none">
        <div className="num text-[28px] font-bold" style={{ color }}>
          {Math.round(s)}
        </div>
        {label && <div className="mt-1 text-[10px] uppercase tracking-[0.12em] text-dim">{label}</div>}
      </div>
    </div>
  );
}

const CHECK_ICON: Record<CheckStatus, ReactNode> = {
  pass: <CheckCircle2 size={16} className="text-up" aria-label="OK" />,
  warn: <TriangleAlert size={16} className="text-warn" aria-label="Ostrzeżenie" />,
  fail: <XCircle size={16} className="text-down" aria-label="Błąd" />,
  unknown: <CircleHelp size={16} className="text-dim" aria-label="Nieznane" />,
};

const VERDICT: Record<SecurityReport['verdict'], { label: string; tone: 'up' | 'warn' | 'down' }> = {
  safe: { label: 'Bezpieczny', tone: 'up' },
  caution: { label: 'Ostrożnie', tone: 'warn' },
  danger: { label: 'Niebezpieczny', tone: 'down' },
};

const authLabel = (v: string | null | undefined) => (v === undefined ? 'nieznane' : v === null ? 'odebrane' : shortAddr(v, 4));

/* ---------- Security ---------- */

export function SecurityView({ report }: { report: SecurityReport }) {
  const v = VERDICT[report.verdict];
  const order: CheckStatus[] = ['fail', 'warn', 'unknown', 'pass'];
  const checks = [...report.checks].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const maxHolder = Math.max(1, ...report.topHolders.map((h) => h.pct));
  return (
    <>
      <Section title="Bezpieczeństwo" icon={<ShieldAlert size={14} />} right={<span className="text-[11px] text-dim">sprawdzono {timeAgo(report.checkedAt)}</span>}>
        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <ScoreGauge score={report.score} label="security" />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <Badge tone={v.tone} className="h-6 px-2 text-[12px]">
                {v.label}
              </Badge>
              {report.hardFail && (
                <Badge tone="down" className="h-6 px-2 text-[12px]">
                  <AlertOctagon size={12} /> Twardy FAIL – bot nie kupi
                </Badge>
              )}
              {report.honeypot && <Badge tone="down">Honeypot</Badge>}
            </div>
          </div>
          <div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat label="Top 10 holderów" value={report.top10Pct === null ? '—' : fmtPct(report.top10Pct, { sign: false })} />
              <Stat label="Płynność" value={fmtUsdCompact(report.liquidity.usd)} sub={report.liquidity.lpLockedPct !== undefined ? `LP zablok. ${fmtPct(report.liquidity.lpLockedPct, { sign: false })}` : undefined} />
              {report.rugcheckScore !== undefined && <Stat label="RugCheck" value={fmtNum(report.rugcheckScore)} />}
              <Stat label="Mint authority" value={<span className={report.mintAuthority ? 'text-down' : report.mintAuthority === null ? 'text-up' : 'text-muted'}>{authLabel(report.mintAuthority)}</span>} />
              <Stat label="Freeze authority" value={<span className={report.freezeAuthority ? 'text-down' : report.freezeAuthority === null ? 'text-up' : 'text-muted'}>{authLabel(report.freezeAuthority)}</span>} />
              {(report.buyTax !== undefined || report.sellTax !== undefined) && (
                <Stat label="Podatek kup./sprz." value={`${fmtPct(report.buyTax, { sign: false })} / ${fmtPct(report.sellTax, { sign: false })}`} />
              )}
            </div>
          </div>
        </div>
      </Section>

      <Section title={`Kontrole (${report.checks.length})`}>
        {checks.length === 0 ? (
          <p className="text-[12px] text-muted">Brak wyników kontroli.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2.5 bg-panel-2/40 px-3 py-2">
                <span className="mt-0.5 shrink-0">{CHECK_ICON[c.status]}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-medium">{c.label}</span>
                    {c.penalty > 0 && <span className="num shrink-0 text-[11px] text-down">−{c.penalty}</span>}
                  </div>
                  {c.detail && <p className="break-words text-[12px] text-muted">{c.detail}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Top holderzy"
        right={<TextLink href={report.bubblemapsUrl || bubblemapsUrl(report.chain, report.address)}>Bubblemaps</TextLink>}
      >
        {report.topHolders.length === 0 ? (
          <p className="text-[12px] text-muted">Brak danych o holderach.</p>
        ) : (
          <ul className="space-y-1.5">
            {report.topHolders.slice(0, 15).map((h, i) => (
              <li key={h.address + i} className="grid grid-cols-[1.25rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-[12px]">
                <span className="num text-dim">{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <a href={explorerAddressUrl(report.chain, h.owner ?? h.address)} target="_blank" rel="noopener noreferrer" className="num truncate text-muted hover:text-fg">
                      {h.label ?? shortAddr(h.owner ?? h.address, 5)}
                    </a>
                    {h.insider && <Badge tone="down">insider</Badge>}
                  </div>
                  <Bar value={h.pct} max={maxHolder} tone={h.insider ? 'down' : h.pct > 10 ? 'warn' : 'accent'} className="mt-1" />
                </div>
                <span className="num text-right">{fmtPct(h.pct, { sign: false })}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Insiderzy, snajperzy, dev">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Snajperzy" value={report.snipers ? `${report.snipers.count}` : '—'} sub={report.snipers ? `${fmtPct(report.snipers.pctSupply, { sign: false })} podaży` : undefined} />
          <Stat label="Bundle" value={report.bundle ? `${report.bundle.wallets} portf.` : '—'} sub={report.bundle ? `${fmtPct(report.bundle.pctSupply, { sign: false })} podaży` : undefined} />
          <Stat
            label="Dev"
            value={report.dev.balancePct !== undefined ? fmtPct(report.dev.balancePct, { sign: false }) : '—'}
            sub={report.dev.sold === undefined ? undefined : report.dev.sold ? 'sprzedał' : 'trzyma'}
          />
          {report.dev.initialBuyPct !== undefined && <Stat label="Dev – zakup startowy" value={fmtPct(report.dev.initialBuyPct, { sign: false })} />}
          {report.dev.otherTokens !== undefined && (
            <Stat label="Inne tokeny dev" value={fmtNum(report.dev.otherTokens)} sub={report.dev.otherTokens > 5 ? 'seryjny deployer' : undefined} />
          )}
          {report.dev.address && <Stat label="Adres dev" value={<CopyAddress address={report.dev.address} chain={report.chain} />} />}
        </div>
        {report.insiderNetworks.length > 0 && (
          <div className="mt-3">
            <p className="mb-1.5 text-[12px] font-medium text-muted">Sieci insiderów</p>
            <ul className="space-y-1.5">
              {report.insiderNetworks.map((n) => (
                <li key={n.id} className="flex items-center gap-2 rounded-lg border border-line bg-panel-2/40 px-3 py-2 text-[12px]">
                  <Network size={14} className="shrink-0 text-down" />
                  <span className="min-w-0 flex-1 truncate">
                    {n.type} · <span className="num">{n.size}</span> portfeli
                  </span>
                  <span className="num shrink-0 text-down">{fmtPct(n.pctSupply, { sign: false })}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {report.sources.length > 0 && <p className="mt-3 text-[11px] text-dim">Źródła: {report.sources.join(', ')}</p>}
      </Section>
    </>
  );
}

/* ---------- AI ---------- */

const DECISION: Record<AiAnalysis['decision'], { label: string; tone: 'up' | 'warn' | 'muted' }> = {
  buy: { label: 'KUP', tone: 'up' },
  watch: { label: 'OBSERWUJ', tone: 'warn' },
  skip: { label: 'POMIŃ', tone: 'muted' },
};

const BOT1_DECISION: Record<Bot1Eval['decision'], { label: string; tone: 'up' | 'warn' | 'down' }> = {
  buy: { label: 'Kupno', tone: 'up' },
  watch: { label: 'Obserwacja', tone: 'warn' },
  skip: { label: 'Pomijam', tone: 'down' },
};

export function Bot1View({ e }: { e: Bot1Eval }) {
  const d = BOT1_DECISION[e.decision];
  return (
    <Section title="BOT 1 – Smart Money & Momentum" icon={<Bot size={14} />} right={<Badge tone={d.tone}>{d.label}</Badge>}>
      <div className="flex items-center gap-4">
        <ScoreGauge score={e.score} label="ocena BOT 1" size={112} />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3">
          <Stat label="Dane" value={`${Math.round(e.confidence * 100)}%`} sub="wag z realnymi danymi" />
          <Stat label="Wielkość" value={e.sizeUsd > 0 ? `$${e.sizeUsd}` : '—'} />
        </div>
      </div>
      <p className="mt-3 text-[13px]">{e.summary}</p>
      {e.blockers.length > 0 && (
        <div className="mt-3">
          <ListBlock title="Blokady zakupu" items={e.blockers} tone="down" />
        </div>
      )}
      <ul className="mt-4 space-y-2">
        {e.components.map((c) => (
          <li key={c.id} className="text-[12px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{c.label}</span>
              <span className="num shrink-0 text-muted">
                {c.score === null ? <span className="text-dim">brak danych</span> : <span className={c.score >= 65 ? 'text-up' : c.score < 45 ? 'text-down' : undefined}>{c.score}</span>}{' '}
                <span className="text-dim">waga {c.weight}</span>
              </span>
            </div>
            <Bar value={c.score ?? 0} tone={c.score === null ? 'muted' : c.score >= 65 ? 'up' : c.score < 45 ? 'down' : 'warn'} className="mt-1" />
            <p className="mt-0.5 text-[11px] text-dim">{c.note}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-dim">
        Plan wyjścia: SL -{e.exitPlan.stopLossPct}%, TP +{e.exitPlan.takeProfits.map((t) => `${t.pct}% (${Math.round(t.sellFraction * 100)}%)`).join(', +')}, trailing {e.exitPlan.trailingStopPct}%, time stop {e.exitPlan.timeStopMin} min.
      </p>
    </Section>
  );
}

export function AiView({ analysis }: { analysis: AiAnalysis }) {
  const d = DECISION[analysis.decision];
  return (
    <Section title="Analiza AI" icon={<Sparkles size={14} />} right={<span className="text-[11px] text-dim">{timeAgo(analysis.createdAt)}</span>}>
      <div className="flex flex-wrap items-center gap-4">
        <ScoreGauge score={analysis.score} label="AI score" size={112} />
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Decyzja" value={<Badge tone={d.tone}>{d.label}</Badge>} />
          <Stat label="Pewność" value={fmtRatio(analysis.confidence)} />
          <Stat label="Proponowana wielkość" value={analysis.sizeUsd > 0 ? `$${fmtNum(analysis.sizeUsd, 2)}` : '—'} />
        </div>
      </div>

      {analysis.llmSummary && (
        <div className="mt-3 rounded-lg border border-accent/25 bg-accent-soft/20 p-3 text-[13px] leading-relaxed">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
            <Bot size={13} /> Podsumowanie LLM
          </div>
          <p className="whitespace-pre-line text-fg/90">{analysis.llmSummary}</p>
        </div>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <ListBlock title="Za" items={analysis.reasons} tone="up" />
        <ListBlock title="Ryzyka" items={analysis.risks} tone="down" />
      </div>

      {analysis.social && (
        <div className="mt-4">
          <p className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-muted">
            <XLogo size={12} /> Aktywność na X
            <span className="ml-auto text-[11px] font-normal text-dim">sprawdzono {timeAgo(analysis.social.checkedAt)}</span>
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Wzmianki" value={fmtNum(analysis.social.mentions)} />
            <Stat label="Autorzy" value={fmtNum(analysis.social.uniqueAuthors)} />
            <Stat label="Zaangażowanie" value={fmtCompact(analysis.social.engagement)} sub="polubienia + RT + odp." />
            <Stat label="Najnowszy post" value={analysis.social.newestAt ? timeAgo(analysis.social.newestAt) : '—'} />
          </div>
          {analysis.social.mentions === 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-dim">
              <MessageSquare size={12} /> Brak wzmianek w ostatnim oknie wyszukiwania X.
            </p>
          )}
        </div>
      )}

      {analysis.factors.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-[12px] font-medium text-muted">Czynniki</p>
          <ul className="space-y-2">
            {analysis.factors.map((f) => (
              <li key={f.name} className="text-[12px]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{f.name}</span>
                  <span className="num shrink-0 text-muted">
                    <span className={f.value > 0 ? 'text-up' : f.value < 0 ? 'text-down' : undefined}>
                      {f.value > 0 ? '+' : ''}
                      {fmtNum(f.value, 2)}
                    </span>{' '}
                    <span className="text-dim">× waga {fmtNum(f.weight, 0)}</span>
                  </span>
                </div>
                {/* factor value is −1…+1 (server analyzer) → bar 0…100 centred at 50 */}
                <Bar value={(Math.max(-1, Math.min(1, f.value)) + 1) * 50} tone={f.value > 0.15 ? 'up' : f.value < -0.15 ? 'down' : 'muted'} className="mt-1" />
                {f.note && <p className="mt-0.5 text-[11px] text-dim">{f.note}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(analysis.narratives.length > 0 || analysis.suspicious.length > 0) && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {analysis.narratives.map((n) => (
            <Badge key={n} tone="accent">
              #{n}
            </Badge>
          ))}
          {analysis.suspicious.map((n) => (
            <Badge key={n} tone="down">
              {n}
            </Badge>
          ))}
        </div>
      )}
    </Section>
  );
}

function ListBlock({ title, items, tone }: { title: string; items: string[]; tone: 'up' | 'down' }) {
  return (
    <div className={cx('rounded-lg border p-3', tone === 'up' ? 'border-up/20 bg-up-soft/15' : 'border-down/20 bg-down-soft/15')}>
      <p className={cx('mb-1.5 text-[12px] font-semibold', tone === 'up' ? 'text-up' : 'text-down')}>{title}</p>
      {items.length === 0 ? (
        <p className="text-[12px] text-dim">—</p>
      ) : (
        <ul className="space-y-1 text-[12px] text-fg/90">
          {items.map((r, i) => (
            <li key={i} className="flex gap-1.5">
              <span className={tone === 'up' ? 'text-up' : 'text-down'}>{tone === 'up' ? '+' : '−'}</span>
              <span className="min-w-0 break-words">{r}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- Early (pump.fun) ---------- */

export function EarlyView({ early }: { early: EarlyStats }) {
  return (
    <Section title="Wczesne statystyki (pump.fun)" icon={<Rocket size={14} />} right={early.migrated ? <Badge tone="up">zmigrowany</Badge> : <Badge tone="warn">bonding curve</Badge>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Utworzony" value={fmtAge(early.createdAt)} sub="temu" />
        <Stat label="Kupna / sprzedaże" value={`${fmtNum(early.buys)} / ${fmtNum(early.sells)}`} />
        <Stat label="Unikalni kupujący" value={fmtNum(early.uniqueBuyers)} />
        <Stat label="Wolumen" value={`${fmtNum(early.volumeSol, 1)} SOL`} />
        <Stat label="MC" value={`${fmtNum(early.lastMarketCapSol, 0)} SOL`} />
        <Stat label="Dev – zakup" value={fmtPct(early.devInitialBuyPct, { sign: false })} sub={early.devSold ? 'dev sprzedał' : 'dev trzyma'} />
        <Stat label="Snajperzy" value={early.snipers.count} sub={`${fmtPct(early.snipers.pctSupply, { sign: false })} podaży`} />
        <Stat label="Bundle" value={`${early.bundle.wallets} portf.`} sub={`${fmtPct(early.bundle.pctSupply, { sign: false })} podaży`} />
        <Stat label="Twórca" value={<CopyAddress address={early.creator} chain="solana" />} />
      </div>
    </Section>
  );
}

/* ---------- Price history ---------- */

type TickRange = '6' | '24' | '168';

export function PriceSection({ chain, address }: { chain: Chain; address: string }) {
  const [hours, setHours] = useState<TickRange>('24');
  const [ticks, setTicks] = useState<PriceTick[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const entry = useStore((s) => s.openPositions.find((p) => p.chain === chain && p.address === address)?.entryPrice);

  useEffect(() => {
    let alive = true;
    setTicks(null);
    setError(null);
    api
      .ticks(chain, address, Number(hours))
      .then((t) => alive && setTicks(t))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [chain, address, hours]);

  const first = ticks?.[0];
  const last = ticks?.[ticks.length - 1];
  const change = first && last && first.price > 0 ? (last.price / first.price - 1) * 100 : null;

  return (
    <Section
      title="Wykres ceny"
      icon={<LineChart size={14} />}
      right={
        <Segmented
          size="sm"
          value={hours}
          onChange={setHours}
          options={[
            { value: '6', label: '6h' },
            { value: '24', label: '24h' },
            { value: '168', label: '7d' },
          ]}
        />
      }
    >
      {ticks && ticks.length >= 2 && (
        <div className="mb-1 flex items-baseline gap-2">
          <span className="num text-[15px] font-semibold">{fmtPrice(last?.price)}</span>
          <PctText v={change} className="text-[12px]" />
          <span className="ml-auto text-[11px] text-dim">{ticks.length} pkt.</span>
        </div>
      )}
      <div className="h-[200px]">
        {error ? (
          <ErrorNote error={error} />
        ) : !ticks ? (
          <Skeleton className="h-full w-full" />
        ) : ticks.length < 2 ? (
          <Empty title="Brak historii cen – token nie był jeszcze analizowany" hint="Ceny zapisują się, gdy skaner analizuje token." />
        ) : (
          <Suspense fallback={<Skeleton className="h-full w-full" />}>
            <PriceChart ticks={ticks} entry={entry} />
          </Suspense>
        )}
      </div>
    </Section>
  );
}

/* ---------- Token header ---------- */

export function TokenHeader({ token, security }: { token: TokenRow; security?: SecurityReport | null }) {
  return (
    <div className="px-4 pb-4 pt-5">
      <div className="flex items-start gap-3 pr-10">
        <TokenIcon src={token.imageUrl} symbol={token.symbol} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-[17px] font-bold">{token.symbol}</h2>
            <ChainBadge chain={token.chain} />
            <StatusBadge status={token.status} reason={token.rejectReason} />
            {token.onBondingCurve && <Badge tone="warn">bonding curve</Badge>}
          </div>
          <p className="truncate text-[12px] text-muted">{token.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2">
            <CopyAddress address={token.address} chain={token.chain} />
            <TokenLinks token={token} bubbles={security?.bubblemapsUrl} />
          </div>
        </div>
      </div>
      {token.rejectReason && (
        <p className="mt-3 rounded-lg border border-down/25 bg-down-soft/30 px-3 py-2 text-[12px] text-[#ffb3bd]">Powód odrzucenia: {token.rejectReason}</p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Cena" value={fmtPrice(token.priceUsd)} sub={<PctText v={token.priceChange1h} />} />
        <Stat label="Market cap" value={fmtUsdCompact(token.marketCap)} />
        <Stat label="Płynność" value={fmtUsdCompact(token.liquidityUsd)} />
        <Stat label="Wiek" value={fmtAge(token.pairCreatedAt ?? token.firstSeen)} />
        <Stat label="Vol 5m / 1h" value={`${fmtUsdCompact(token.volume5m)} / ${fmtUsdCompact(token.volume1h)}`} />
        <Stat label="Zmiana 5m / 24h" value={<><PctText v={token.priceChange5m} /> / <PctText v={token.priceChange24h} /></>} />
        <Stat label="Kupna/Sprz. 1h" value={`${fmtCompact(token.buys1h)} / ${fmtCompact(token.sells1h)}`} />
        <Stat label="Smart money" value={token.smartMoneyBuys} />
      </div>
      {token.description && <p className="mt-3 line-clamp-4 break-words text-[12px] text-muted">{token.description}</p>}
      <p className="mt-2 text-[11px] text-dim">
        {CHAIN_LABEL[token.chain]} · {token.dexId ?? '—'} · źródła: {token.sources.join(', ') || '—'}
      </p>
    </div>
  );
}

export function DetailBody({ detail }: { detail: TokenDetail }) {
  const ref = detail.token ?? detail.security ?? detail.analysis;
  return (
    <>
      {detail.token && <TokenHeader token={detail.token} security={detail.security} />}
      {ref && <PriceSection chain={ref.chain} address={ref.address} />}
      {detail.security ? (
        <SecurityView report={detail.security} />
      ) : (
        <Section title="Bezpieczeństwo">
          <p className="text-[12px] text-muted">Raport bezpieczeństwa nie jest jeszcze gotowy.</p>
        </Section>
      )}
      {detail.analysis?.bot1 && <Bot1View e={detail.analysis.bot1} />}
      {detail.analysis ? (
        <AiView analysis={detail.analysis} />
      ) : (
        <Section title="Analiza AI">
          <p className="text-[12px] text-muted">Brak analizy AI dla tego tokena.</p>
        </Section>
      )}
      {detail.early && <EarlyView early={detail.early} />}
    </>
  );
}

/* ---------- Drawer ---------- */

export function TokenDrawer({ target, onClose }: { target: { chain: Chain; address: string; fallback?: TokenRow } | null; onClose: () => void }) {
  const [detail, setDetail] = useState<TokenDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    let alive = true;
    setDetail(null);
    setError(null);
    api
      .token(target.chain, target.address)
      .then((d) => alive && setDetail({ ...d, token: d.token ?? target.fallback ?? null }))
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [target]);

  return (
    <Drawer open={!!target} onClose={onClose} label="Szczegóły tokena">
      {error && (
        <div className="p-4 pt-14">
          <ErrorNote error={error} />
          {target?.fallback && <TokenHeader token={target.fallback} />}
        </div>
      )}
      {!error && !detail && (
        <div className="space-y-3 p-4 pt-6">
          <div className="flex items-center gap-3">
            <Skeleton className="size-11 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-48" />
            </div>
          </div>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}
      {detail && (detail.token || detail.security || detail.analysis ? <DetailBody detail={detail} /> : <Empty title="Brak danych o tym tokenie" />)}
    </Drawer>
  );
}

