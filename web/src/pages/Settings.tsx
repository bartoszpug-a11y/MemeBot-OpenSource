import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleSlash, Plug, Plus, RotateCcw, Save, Trash2, XCircle } from 'lucide-react';
import { CHAINS, type Chain, type Settings as SettingsT, type SourceStatus } from '../types';
import { api, errMsg } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { useNow, usePoll } from '../lib/hooks';
import { CHAIN_LABEL, fmtDateTime, fmtNum, fmtRatio, fmtUsd, pnlColor, timeAgo } from '../lib/format';
import { ResetWalletModal } from '../components/control';
import { IntegrationsCard, PushCard } from '../components/pwa';
import { Badge, Button, Card, cx, Empty, ErrorNote, inputCls, PageHeader, SkeletonRows, Tip, Toggle } from '../components/ui';

const SIZE_OPTIONS = [5, 10, 15, 20, 30];
const MAX_POSITION = 30;

/* ---------- inputs ---------- */

function NumInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  prefix,
  ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  prefix?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(String(value));
  }, [value, focus]);
  const invalid = text.trim() === '' || !Number.isFinite(Number(text)) || (min !== undefined && Number(text) < min) || (max !== undefined && Number(text) > max);
  return (
    <div className="relative">
      {prefix && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-dim">{prefix}</span>}
      <input
        type="number"
        inputMode="decimal"
        aria-label={ariaLabel}
        aria-invalid={invalid}
        value={text}
        min={min}
        max={max}
        step={step}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          let n = Number(text);
          if (!Number.isFinite(n) || text.trim() === '') n = value;
          if (min !== undefined) n = Math.max(min, n);
          if (max !== undefined) n = Math.min(max, n);
          onChange(n);
          setText(String(n));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
        }}
        className={cx(inputCls, 'num text-right', prefix && 'pl-7', suffix && 'pr-12', invalid && 'border-down/60')}
      />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-dim">{suffix}</span>}
    </div>
  );
}

function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-[11px] text-dim">{hint}</div>}
      </div>
      <div className="w-full shrink-0 sm:w-[220px]">{children}</div>
    </div>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-[11px] text-dim">{hint}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={typeof label === 'string' ? label : undefined} />
    </div>
  );
}

/* ---------- sections ---------- */

function SourcesStatus() {
  const status = useStore((s) => s.status);
  const now = useNow(10000);
  const sources = useMemo(() => [...(status?.sources ?? [])].sort((a, b) => Number(a.ok) - Number(b.ok) || a.name.localeCompare(b.name)), [status]);
  return (
    <Card title="Status integracji" icon={<Plug size={15} />} bodyClass="p-0" actions={status && <span className="text-[11px] text-muted">{sources.filter((s) => s.ok && s.enabled).length}/{sources.length} OK</span>}>
      {!status ? (
        <SkeletonRows rows={4} className="p-3" />
      ) : sources.length === 0 ? (
        <Empty title="Brak danych o źródłach" />
      ) : (
        <ul className="divide-y divide-line">
          {sources.map((s) => (
            <SourceRow key={s.name} s={s} now={now} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function SourceRow({ s, now }: { s: SourceStatus; now: number }) {
  const icon = !s.enabled ? <CircleSlash size={16} className="text-dim" /> : s.ok ? <CheckCircle2 size={16} className="text-up" /> : <XCircle size={16} className="text-down" />;
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 sm:px-4">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium">{s.name}</span>
          {!s.enabled && <Badge>wyłączone</Badge>}
          <span className="num text-[11px] text-dim">
            {fmtNum(s.calls)} wywołań · {fmtNum(s.errors)} błędów
          </span>
          {!!s.rateLimited && (
            <span className="num text-[11px] text-warn" title="HTTP 429: bot automatycznie zwalnia zapytania do tego źródła">
              429 ×{fmtNum(s.rateLimited)}{s.lastRateLimitedAt ? ` (${timeAgo(s.lastRateLimitedAt, now)})` : ''}
            </span>
          )}
        </div>
        <div className="text-[11px] text-muted">
          ostatnio OK: {timeAgo(s.lastOk, now)}
          {s.lastErrorAt ? ` · błąd ${timeAgo(s.lastErrorAt, now)}` : ''}
        </div>
        {s.lastError && <p className="mt-0.5 break-words text-[11px] text-down/90">{s.lastError}</p>}
        {s.note && <p className="mt-0.5 break-words text-[11px] text-dim">{s.note}</p>}
      </div>
    </li>
  );
}

function ResetWallet() {
  const [open, setOpen] = useState(false);
  const { data, reload } = usePoll(() => api.tests(), 60000);
  const archives = data?.archives ?? [];
  return (
    <Card title="Test paper tradingu" icon={<RotateCcw size={15} />}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[13px] font-medium">
            Bieżący test{data ? `: od ${fmtDateTime(data.current.startedAt)}, saldo początkowe ${fmtUsd(data.current.startCapital)}` : ''}
          </div>
          {data && (
            <div className="num text-[11px] text-dim">
              sesja {data.current.id}
              {data.current.endsAt ? ` · ${data.current.ended ? 'zakończona' : 'koniec'} ${fmtDateTime(data.current.endsAt)} (${data.current.durationHours ?? 72} h)` : ''}
            </div>
          )}
          <div className="text-[11px] text-muted">
            „Rozpocznij nowy test” zeruje portfel DEMO (PNL, win rate, pozycje, historia, powiadomienia), ustawia nowe saldo i test na 72 h. Bot zostaje wstrzymany do ręcznego uruchomienia. Poprzednie wyniki trafiają do archiwum.
          </div>
        </div>
        <Button variant="outline" className="shrink-0 whitespace-nowrap border-down/40 text-down hover:bg-down-soft/40" onClick={() => setOpen(true)}>
          <RotateCcw size={15} /> Rozpocznij nowy test
        </Button>
      </div>
      {archives.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-dim">Archiwum testów ({archives.length})</div>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {archives.map((a) => {
              const p = a.strategies[a.primaryStrategy] ?? Object.values(a.strategies)[0];
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-[12px]">
                  <span className="text-muted">
                    {fmtDateTime(a.startedAt)} – {fmtDateTime(a.endedAt)}
                  </span>
                  {p && (
                    <span className="num">
                      start {fmtUsd(a.startCapital)} · PNL <span className={pnlColor(p.totalPnl)}>{fmtUsd(p.totalPnl, { sign: true })}</span> · win rate{' '}
                      {fmtRatio(p.winRate)} · {fmtNum(p.closedPositions)} transakcji
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ResetWalletModal open={open} onClose={() => setOpen(false)} onDone={reload} />
    </Card>
  );
}

function PwaCards() {
  return (
    <div className="mb-3 grid items-start gap-3 sm:mb-4 sm:gap-4 xl:grid-cols-2">
      <PushCard />
      <IntegrationsCard />
    </div>
  );
}

/* ---------- page ---------- */

function validate(s: SettingsT): string[] {
  const e: string[] = [];
  if (s.positionSizes.length === 0) e.push('Wybierz co najmniej jedną wielkość pozycji.');
  if (s.maxPositionUsd > MAX_POSITION) e.push(`Maks. wielkość pozycji nie może przekraczać $${MAX_POSITION}.`);
  if (s.positionSizes.some((x) => x > s.maxPositionUsd)) e.push('Niektóre wielkości pozycji przekraczają maks. wielkość pozycji.');
  const sum = s.takeProfits.reduce((a, t) => a + t.sellFraction, 0);
  if (sum > 1.0001) e.push(`Suma sprzedaży w drabince TP to ${Math.round(sum * 100)}% (maks. 100%).`);
  if (s.takeProfits.some((t) => t.pct <= 0 || t.sellFraction <= 0)) e.push('Poziomy TP muszą mieć dodatni zysk i udział.');
  if (s.stopLossPct <= 0 || s.stopLossPct >= 100) e.push('Stop loss musi być w zakresie 1–99%.');
  if (!Object.values(s.chains).some(Boolean)) e.push('Włącz co najmniej jedną sieć.');
  return e;
}

export default function Settings() {
  const { data, error, loading, reload, setData } = usePoll(() => api.settings(), 120000);
  const strategies = usePoll(() => api.strategies(), 120000);
  const [form, setForm] = useState<SettingsT | null>(null);
  const [saving, setSaving] = useState(false);

  // initialise / re-sync form when server data changes and user has no pending edits
  const dirty = useMemo(() => !!form && !!data && JSON.stringify(form) !== JSON.stringify(data), [form, data]);
  useEffect(() => {
    if (data && (!form || !dirty)) setForm(structuredClone(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const errors = useMemo(() => (form ? validate(form) : []), [form]);

  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = async () => {
    if (!form || errors.length) return;
    setSaving(true);
    try {
      const saved = await api.saveSettings(form);
      setData(saved);
      setForm(structuredClone(saved));
      toast({ level: 'success', title: 'Zapisano ustawienia' });
    } catch (e) {
      toast({ level: 'error', title: 'Nie udało się zapisać', message: errMsg(e) });
    } finally {
      setSaving(false);
    }
  };

  if (!form) {
    return (
      <div>
        <PageHeader title="Ustawienia" />
        <ErrorNote error={error} onRetry={reload} />
        <PwaCards />
        {loading && <SkeletonRows rows={10} />}
        <div className="mt-4">
          <SourcesStatus />
        </div>
      </div>
    );
  }

  const tpSum = form.takeProfits.reduce((a, t) => a + t.sellFraction, 0);

  return (
    <div className="pb-20">
      <PageHeader title="Ustawienia" subtitle="Parametry bota paper tradingu. Zmiany obowiązują od następnego skanu." />
      <ErrorNote error={error} onRetry={reload} />
      <PwaCards />
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-3 sm:space-y-4">
          <Card title="Handel">
            <ToggleRow label="Auto-trade" hint="Bot sam otwiera pozycje (paper)" checked={form.autoTrade} onChange={(v) => set('autoTrade', v)} />
            <div className="my-2 border-t border-line" />
            <div className="mb-1 text-[12px] font-medium text-muted">Sieci</div>
            <div className="grid grid-cols-2 gap-x-6">
              {CHAINS.map((c: Chain) => (
                <ToggleRow key={c} label={CHAIN_LABEL[c]} checked={!!form.chains[c]} onChange={(v) => set('chains', { ...form.chains, [c]: v })} />
              ))}
            </div>
            <div className="my-2 border-t border-line" />
            <Row label="Strategia główna">
              <select className={inputCls} value={form.primaryStrategy} onChange={(e) => set('primaryStrategy', e.target.value)}>
                {(strategies.data ?? []).length === 0 && <option value={form.primaryStrategy}>{form.primaryStrategy}</option>}
                {(strategies.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Row>
            <ToggleRow label="Kupuj na bonding curve" hint="Tokeny pump.fun przed migracją" checked={form.allowBondingCurve} onChange={(v) => set('allowBondingCurve', v)} />
            <Row label="Maks. wiek tokena" hint="Starsze tokeny są pomijane">
              <NumInput value={form.maxTokenAgeMin} onChange={(v) => set('maxTokenAgeMin', v)} min={1} suffix="min" />
            </Row>
            <Row label="Cooldown ponownego wejścia">
              <NumInput value={form.reentryCooldownMin} onChange={(v) => set('reentryCooldownMin', v)} min={0} suffix="min" />
            </Row>
          </Card>

          <Card title="Wielkość pozycji i ryzyko">
            <div className="py-1.5">
              <div className="text-[13px] font-medium">Wielkości pozycji</div>
              <div className="mb-2 text-[11px] text-dim">AI wybiera z tych kwot zależnie od pewności</div>
              <div className="flex flex-wrap gap-2">
                {SIZE_OPTIONS.map((v) => {
                  const on = form.positionSizes.includes(v);
                  const disabled = v > form.maxPositionUsd;
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={on}
                      disabled={disabled && !on}
                      onClick={() => set('positionSizes', on ? form.positionSizes.filter((x) => x !== v) : [...form.positionSizes, v].sort((a, b) => a - b))}
                      className={cx(
                        'num h-11 min-w-14 rounded-lg border px-3 text-[13px] font-semibold transition-colors md:h-9',
                        on ? 'border-accent/60 bg-accent-soft/60 text-fg' : 'border-line-2 bg-panel-2 text-muted hover:text-fg',
                        disabled && 'opacity-40',
                      )}
                    >
                      ${v}
                    </button>
                  );
                })}
              </div>
            </div>
            <Row label="Maks. wielkość pozycji" hint={`Twardy limit $${MAX_POSITION}`}>
              <NumInput value={form.maxPositionUsd} onChange={(v) => set('maxPositionUsd', v)} min={1} max={MAX_POSITION} prefix="$" />
            </Row>
            <Row label="Maks. otwartych pozycji">
              <NumInput value={form.maxOpenPositions} onChange={(v) => set('maxOpenPositions', Math.round(v))} min={1} max={50} />
            </Row>
            <Row label="Maks. ekspozycja" hint="Suma otwartych pozycji">
              <NumInput value={form.maxExposureUsd} onChange={(v) => set('maxExposureUsd', v)} min={1} prefix="$" />
            </Row>
            <Row label="Dzienny limit straty" hint="Po przekroczeniu bot wstrzymuje wejścia">
              <NumInput value={form.dailyMaxLossUsd} onChange={(v) => set('dailyMaxLossUsd', v)} min={0} prefix="$" />
            </Row>
          </Card>

          <Card title="Filtry wejścia">
            <Row label="Min. security score" hint="0–100, 100 = najbezpieczniej">
              <NumInput value={form.minSecurityScore} onChange={(v) => set('minSecurityScore', v)} min={0} max={100} />
            </Row>
            <Row label="Min. AI score">
              <NumInput value={form.minAiScore} onChange={(v) => set('minAiScore', v)} min={0} max={100} />
            </Row>
            <Row label="Min. płynność">
              <NumInput value={form.minLiquidityUsd} onChange={(v) => set('minLiquidityUsd', v)} min={0} step={500} prefix="$" />
            </Row>
          </Card>
        </div>

        <div className="min-w-0 space-y-3 sm:space-y-4">
          <Card title="Wyjścia">
            <Row label="Stop loss" hint="Od ceny wejścia">
              <NumInput value={form.stopLossPct} onChange={(v) => set('stopLossPct', v)} min={1} max={99} suffix="%" />
            </Row>
            <Row label="Trailing stop" hint="Od szczytu, po aktywacji">
              <NumInput value={form.trailingStopPct} onChange={(v) => set('trailingStopPct', v)} min={0} max={99} suffix="%" />
            </Row>
            <Row label="Time stop" hint="Zamknij, jeśli brak ruchu (0 = wył.)">
              <NumInput value={form.timeStopMin} onChange={(v) => set('timeStopMin', v)} min={0} suffix="min" />
            </Row>
            <div className="border-t border-line pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium">Drabinka take-profit</div>
                  <div className={cx('text-[11px]', tpSum > 1.0001 ? 'text-down' : 'text-dim')}>
                    Suma sprzedaży: <span className="num">{Math.round(tpSum * 100)}%</span> pierwotnej pozycji
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    const last = form.takeProfits[form.takeProfits.length - 1];
                    set('takeProfits', [...form.takeProfits, { pct: last ? last.pct * 2 : 50, sellFraction: 0.25 }]);
                  }}
                  disabled={form.takeProfits.length >= 8}
                >
                  <Plus size={14} /> Poziom
                </Button>
              </div>
              {form.takeProfits.length === 0 ? (
                <p className="text-[12px] text-muted">Brak poziomów – wyjście tylko przez SL / trailing / time stop.</p>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 text-[11px] text-dim">
                    <span />
                    <span>Zysk od wejścia</span>
                    <span>Sprzedaj (% pozycji)</span>
                    <span />
                  </div>
                  {form.takeProfits.map((tp, i) => (
                    <div key={i} className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2">
                      <span className="num text-[12px] text-muted">TP{i + 1}</span>
                      <NumInput
                        ariaLabel={`TP${i + 1} zysk`}
                        value={tp.pct}
                        min={1}
                        suffix="%"
                        onChange={(v) => set('takeProfits', form.takeProfits.map((t, j) => (j === i ? { ...t, pct: v } : t)))}
                      />
                      <NumInput
                        ariaLabel={`TP${i + 1} udział`}
                        value={Math.round(tp.sellFraction * 100)}
                        min={1}
                        max={100}
                        suffix="%"
                        onChange={(v) => set('takeProfits', form.takeProfits.map((t, j) => (j === i ? { ...t, sellFraction: v / 100 } : t)))}
                      />
                      <Button size="sm" variant="ghost" aria-label={`Usuń TP${i + 1}`} className="hover:text-down" onClick={() => set('takeProfits', form.takeProfits.filter((_, j) => j !== i))}>
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card title="Wykonanie (symulacja kosztów)">
            <Row label="Slippage" hint={`${(form.slippageBps / 100).toFixed(2)}%`}>
              <NumInput value={form.slippageBps} onChange={(v) => set('slippageBps', Math.round(v))} min={0} max={5000} step={50} suffix="bps" />
            </Row>
            <Row label="Priority fee (Solana)">
              <NumInput value={form.priorityFeeSol} onChange={(v) => set('priorityFeeSol', v)} min={0} step={0.0001} suffix="SOL" />
            </Row>
            {(['base', 'ethereum', 'bsc'] as const).map((c) => (
              <Row key={c} label={`Gas ${CHAIN_LABEL[c]}`} hint="Koszt jednej transakcji">
                <NumInput value={form.evmGasUsd[c]} onChange={(v) => set('evmGasUsd', { ...form.evmGasUsd, [c]: v })} min={0} step={0.01} prefix="$" />
              </Row>
            ))}
          </Card>

          <Card title="Alerty i AI">
            <ToggleRow label="Alerty Telegram (opcjonalnie)" hint="Dodatkowy kanał; główny to powiadomienia PWA" checked={form.telegramAlerts} onChange={(v) => set('telegramAlerts', v)} />
            <ToggleRow
              label={
                <span className="inline-flex items-center gap-1.5">
                  Analiza LLM
                  <Tip content="Dodatkowe podsumowanie i ocena przez model językowy. Bez LLM działa scoring heurystyczny.">
                    <span className="text-dim">(?)</span>
                  </Tip>
                </span>
              }
              checked={form.llmEnabled}
              onChange={(v) => set('llmEnabled', v)}
            />
          </Card>

          <ResetWallet />
        </div>
      </div>

      <div className="mt-3 sm:mt-4">
        <SourcesStatus />
      </div>

      {/* sticky save bar */}
      {(dirty || errors.length > 0) && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+3.5rem)] z-30 px-3 pb-2 animate-slide-up lg:bottom-0 lg:left-[208px] lg:pb-4">
          <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-xl border border-line-2 bg-panel-2/95 p-3 shadow-2xl backdrop-blur sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 text-[12px]">
              {errors.length > 0 ? (
                <ul className="space-y-0.5 text-down">
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              ) : (
                <span className="text-muted">Masz niezapisane zmiany.</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button onClick={() => data && setForm(structuredClone(data))} disabled={!dirty}>
                Odrzuć
              </Button>
              <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || errors.length > 0}>
                <Save size={15} /> Zapisz
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
