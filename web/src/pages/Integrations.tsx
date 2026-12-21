import { useState } from 'react';
import { Activity, KeyRound, PlugZap, RefreshCw } from 'lucide-react';
import { api, errMsg } from '../lib/api';
import { toast } from '../lib/store';
import { useNow, usePoll } from '../lib/hooks';
import { fmtDateTime, fmtNum, timeAgo } from '../lib/format';
import { Badge, Button, Card, cx, ErrorNote, PageHeader, SkeletonRows } from '../components/ui';
import type { IntegrationReport, IntegrationState } from '../types';

const STATE: Record<IntegrationState, { label: string; tone: 'up' | 'down' | 'warn' | 'accent' | 'muted'; dot: string }> = {
  ok: { label: 'działa', tone: 'up', dot: 'bg-up' },
  degraded: { label: 'ograniczone', tone: 'warn', dot: 'bg-warn' },
  error: { label: 'błąd', tone: 'down', dot: 'bg-down' },
  idle: { label: 'bez wywołań', tone: 'muted', dot: 'bg-dim' },
  off: { label: 'wyłączone', tone: 'muted', dot: 'bg-line-2' },
  not_integrated: { label: 'nie zintegrowane', tone: 'muted', dot: 'bg-line-2' },
};
const ORDER: IntegrationState[] = ['error', 'degraded', 'ok', 'idle', 'off', 'not_integrated'];

function Quota({ q }: { q: NonNullable<IntegrationReport['quota']> }) {
  const pct = q.limit ? Math.min(100, (q.used / q.limit) * 100) : 0;
  return (
    <div className="mt-2">
      <div className="flex justify-between text-[11px] text-muted">
        <span>
          {q.label} ({q.period})
        </span>
        <span className="num">
          {fmtNum(q.used)} / {fmtNum(q.limit)}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-3">
        <div className={cx('h-full rounded-full', pct > 90 ? 'bg-down' : pct > 70 ? 'bg-warn' : 'bg-up')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Row({ i, now }: { i: IntegrationReport; now: number }) {
  const [open, setOpen] = useState(false);
  const st = STATE[i.state];
  return (
    <li className="px-3 py-3 sm:px-4">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-start gap-2.5 text-left" aria-expanded={open}>
        <span className={cx('mt-1.5 size-2.5 shrink-0 rounded-full', st.dot)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[14px] font-semibold">{i.name}</span>
            <Badge tone={st.tone}>{st.label}</Badge>
            {i.fresh === false && i.configured && i.state !== 'idle' && <Badge tone="warn">dane nieświeże</Badge>}
            {!!i.rateLimited && <Badge tone="warn">429 ×{fmtNum(i.rateLimited)}</Badge>}
            {i.slowdown > 1 && <Badge tone="warn">spowolnienie ×{i.slowdown}</Badge>}
          </div>
          <div className="mt-0.5 text-[11px] text-muted">
            {i.category} · wpływ na decyzje: {i.decisionImpact}
            {i.lastOk ? ` · ostatnio OK ${timeAgo(i.lastOk, now)}` : ''}
          </div>
          <div className="num mt-0.5 text-[11px] text-dim">
            zapytania: dziś {fmtNum(i.requests.today)} · 7 dni {fmtNum(i.requests.last7d)} · miesiąc {fmtNum(i.requests.month)} · błędy {fmtNum(i.errors)}
          </div>
          {i.quota && <Quota q={i.quota} />}
          {i.lastError && (i.state === 'error' || i.state === 'degraded') && (
            <p className="mt-1 break-words text-[11px] text-down/90">
              {i.lastErrorAt ? `${timeAgo(i.lastErrorAt, now)}: ` : ''}
              {i.lastError}
            </p>
          )}
        </div>
      </button>
      {open && (
        <div className="ml-5 mt-2 space-y-2 rounded-lg border border-line bg-panel-2/60 p-3 text-[12px]">
          {i.key && (
            <div className="flex items-center gap-1.5 text-muted">
              <KeyRound size={13} />
              <span>
                {i.key.env}: {i.key.set ? `ustawiony (${i.key.masked})` : i.key.required ? 'brak – wymagany do działania' : 'brak – działa bez klucza (niższe limity)'}
              </span>
            </div>
          )}
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-dim">Jak bot używa danych</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
              {i.usedFor.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-dim">Darmowy plan</div>
              <p className="text-muted">{i.freePlan}</p>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-dim">Limit ustawiony w bocie</div>
              <p className="text-muted">{i.ourLimit}</p>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-dim">Błędy i niedostępność</div>
            <p className="text-muted">{i.errorHandling}</p>
          </div>
          {i.extra && (
            <div className="num flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-dim">
              {Object.entries(i.extra).map(([k, v]) => (
                <span key={k}>
                  {k}: {String(v)}
                </span>
              ))}
            </div>
          )}
          {i.lastTest && (
            <p className={cx('text-[11px]', i.lastTest.ok ? 'text-up' : i.lastTest.ok === false ? 'text-down' : 'text-muted')}>
              Ostatni test: {i.lastTest.ok ? 'OK' : i.lastTest.ok === false ? 'BŁĄD' : 'pominięty'} – {i.lastTest.detail}
              {i.lastTest.ms != null ? ` (${i.lastTest.ms} ms)` : ''}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export default function Integrations() {
  const now = useNow(10000);
  const { data, error, loading, reload } = usePoll(() => api.integrations(), 30000);
  const [busy, setBusy] = useState(false);
  const list = [...(data?.integrations ?? [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const counts = ORDER.map((s) => [s, list.filter((i) => i.state === s).length] as const).filter(([, n]) => n);

  const test = async () => {
    setBusy(true);
    try {
      const r = await api.testIntegrations();
      const bad = r.filter((x) => x.ok === false).length;
      toast({ level: bad ? 'warn' : 'success', title: 'Test integracji zakończony', message: `${r.filter((x) => x.ok).length} OK, ${bad} błędów, ${r.filter((x) => x.ok === null).length} pominiętych` });
      await reload();
    } catch (e) {
      toast({ level: 'error', title: 'Test nie powiódł się', message: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Integracje API"
        subtitle={data ? `Ostatni pełny test: ${data.lastTestAt ? fmtDateTime(data.lastTestAt) : 'jeszcze nie wykonano'} · klucze pokazywane tylko jako ostatnie 4 znaki` : undefined}
        actions={
          <Button onClick={test} loading={busy} variant="primary">
            <RefreshCw size={15} /> Testuj wszystkie
          </Button>
        }
      />
      {error && <ErrorNote error={error} />}
      <Card
        title="Status źródeł danych"
        icon={<PlugZap size={15} />}
        bodyClass="p-0"
        actions={
          <span className="flex flex-wrap gap-1.5">
            {counts.map(([s, n]) => (
              <Badge key={s} tone={STATE[s].tone}>
                {STATE[s].label} {n}
              </Badge>
            ))}
          </span>
        }
      >
        {loading && !data ? (
          <SkeletonRows rows={6} className="p-3" />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((i) => (
              <Row key={i.id} i={i} now={now} />
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-dim">
        <Activity size={12} /> Stuknij integrację, aby zobaczyć, jak bot używa danych, limity i obsługę błędów. Test wykonuje tylko najtańsze zapytania.
      </p>
    </div>
  );
}
