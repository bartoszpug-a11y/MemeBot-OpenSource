// Paper-trading test sessions: start a clean test (new virtual balance) and keep previous results in an archive,
// so the self-analysis (insights) can still learn from earlier mistakes. PAPER ONLY: nothing here touches real funds.
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDb, kvGet, kvSet } from '../core/db.js';
import { log } from '../core/log.js';
import type { PortfolioSummary, Position } from '../core/types.js';
import { registry } from '../intel/registry.js';
import { notify } from '../infra/notify.js';
import { backupState, isSuperseded, stateBackupEnabled } from '../infra/stateBackup.js';
import { engine } from './engine.js';
import { getSettings, STRATEGIES, updateSettings } from './settings.js';
import { sleep } from '../core/util.js';

export interface TestSession {
  id: string; // unique, e.g. s-20261220-1705-a1b2c3
  startedAt: number;
  startCapital: number;
  durationHours?: number;
  endsAt?: number;
  ended?: boolean;
  armedAt?: number; // first manual start: the test window runs from here
}

export interface NewTestOptions {
  capital: number;
  durationHours?: number; // default 72
  maxOpenPositions?: number;
  reason?: string;
}

const newSessionId = (t: number) => {
  const d = new Date(t).toISOString();
  return `s-${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}-${randomBytes(3).toString('hex')}`;
};

export interface TestArchiveSummary {
  id: string;
  startedAt: number;
  endedAt: number;
  startCapital: number;
  primaryStrategy: string;
  reason: string;
  strategies: Record<string, PortfolioSummary>;
}

const MAX_ARCHIVED_POSITIONS = 3000;

export function currentSession(): TestSession {
  const s = kvGet<TestSession | null>('test:session', null);
  if (s) return s;
  const first = getDb().prepare('SELECT MIN(t) t FROM equity').get() as { t: number | null };
  const primary = engine.summary(getSettings().primaryStrategy);
  return { id: 'test-1', startedAt: first.t ?? Date.now(), startCapital: primary.startingCapital };
}

export function listArchives(): TestArchiveSummary[] {
  const rows = getDb().prepare('SELECT summary FROM test_archives ORDER BY ended_at DESC').all() as { summary: string }[];
  return rows.map((r) => JSON.parse(r.summary));
}

let archCache: { n: number; byStrategy: Map<string, Position[]> } | null = null;
/** Closed positions from all archived tests (for self-analysis). */
export function archivedClosed(strategy: string): Position[] {
  const n = (getDb().prepare('SELECT COUNT(*) c FROM test_archives').get() as { c: number }).c;
  if (!archCache || archCache.n !== n) {
    const byStrategy = new Map<string, Position[]>();
    for (const r of getDb().prepare('SELECT positions FROM test_archives').all() as { positions: string }[]) {
      for (const p of JSON.parse(r.positions) as Position[]) {
        if (p.status !== 'closed') continue;
        byStrategy.set(p.strategy, [...(byStrategy.get(p.strategy) ?? []), p]);
      }
    }
    archCache = { n, byStrategy };
  }
  return archCache.byStrategy.get(strategy) ?? [];
}

/** Push the new state to GitHub right away, so a restart cannot restore the old balance. */
async function backupNow(): Promise<boolean> {
  if (!stateBackupEnabled()) return true;
  for (let i = 0; i < 5; i++) {
    try {
      await backupState();
      return true;
    } catch (e) {
      log.warn({ err: (e as Error).message, attempt: i + 1 }, 'backup after new test failed, retrying');
      await sleep(3000 * (i + 1));
    }
  }
  return false;
}

export async function startNewTest(opts: NewTestOptions | number): Promise<{ session: TestSession; archived: TestArchiveSummary | null; backedUp: boolean }> {
  const o: NewTestOptions = typeof opts === 'number' ? { capital: opts } : opts;
  const capital = o.capital;
  const reason = o.reason ?? 'Nowy test uruchomiony z panelu';
  const durationHours = o.durationHours ?? 72;
  const db = getDb();
  const prev = currentSession();
  const now = Date.now();
  const positions = (db.prepare('SELECT data FROM positions ORDER BY opened_at DESC LIMIT ?').all(MAX_ARCHIVED_POSITIONS) as { data: string }[]).map((r) => JSON.parse(r.data) as Position);
  const trades = (db.prepare('SELECT COUNT(*) c FROM trades').get() as { c: number }).c;

  let archived: TestArchiveSummary | null = null;
  if (positions.length || trades) {
    const strategies: Record<string, PortfolioSummary> = {};
    for (const s of STRATEGIES) strategies[s.id] = engine.summary(s.id);
    archived = { id: `${prev.id}-arch-${now.toString(36)}`, startedAt: prev.startedAt, endedAt: now, startCapital: prev.startCapital, primaryStrategy: getSettings().primaryStrategy, reason, strategies };
    db.prepare('INSERT OR REPLACE INTO test_archives(id, started_at, ended_at, summary, positions) VALUES(?,?,?,?,?)').run(archived.id, archived.startedAt, now, JSON.stringify(archived), JSON.stringify(positions));
  }

  // Clean slate: positions, trades, equity (resetWallet), notifications; portfolios at the new balance.
  // A new test never starts trading on its own: it waits for a manual start.
  engine.running = false;
  engine.saveBotState();
  if (o.maxOpenPositions) updateSettings({ maxOpenPositions: o.maxOpenPositions });
  engine.resetWallet(capital);
  db.exec('DELETE FROM notifications;');
  const released = registry.releaseBought();
  const archivesCount = (db.prepare('SELECT COUNT(*) c FROM test_archives').get() as { c: number }).c;
  const session: TestSession = { id: newSessionId(now), startedAt: now, startCapital: capital, durationHours, endsAt: now + durationHours * 3600_000 };
  kvSet('test:session', session);
  notify('info', 'Nowy test paper tradingu', `Sesja ${session.id}, saldo $${capital}, czas ${durationHours} h. Bot wstrzymany – uruchom go ręcznie. ${archived ? `Poprzednie wyniki zarchiwizowane (testów w archiwum: ${archivesCount}).` : 'Brak wcześniejszych wyników do archiwizacji.'}`);
  log.info({ session: session.id, capital, durationHours, archived: archived?.id, released }, 'new paper test started (paused)');

  const backedUp = await backupNow();
  if (!backedUp) notify('warn', 'Kopia stanu nie zapisana', 'Nie udało się zapisać nowego stanu na GitHubie. Spróbuję ponownie przy kolejnym zapisie (co 10 min).');
  return { session, archived, backedUp };
}

/**
 * One-time reset requested via a committed file (server/reset-request.json), applied once per id after the
 * GitHub state restore. The applied id is stored in kv (and so in the backup), so restarts do not repeat it.
 */
export async function applyResetRequest(): Promise<void> {
  const file = fileURLToPath(new URL('../../reset-request.json', import.meta.url));
  if (!existsSync(file)) return;
  try {
    const req = JSON.parse(readFileSync(file, 'utf8')) as { id: string; capital: number; reason?: string; durationHours?: number; maxOpenPositions?: number };
    if (!req.id || !(req.capital >= 10)) return;
    const applied = kvGet<string[] | string>('test:resetApplied', []);
    const list = Array.isArray(applied) ? applied : [applied];
    if (list.includes(req.id)) return;
    kvSet('test:resetApplied', [...list, req.id]);
    await startNewTest({ capital: req.capital, durationHours: req.durationHours, maxOpenPositions: req.maxOpenPositions, reason: req.reason ?? `Reset z wdrożenia (${req.id})` });
  } catch (e) {
    log.error({ err: (e as Error).message }, 'reset request failed');
  }
}

/** First manual start of a session that has no trades yet: the test window (72 h) starts now. */
export function armSessionOnStart(): TestSession | null {
  const s = kvGet<TestSession | null>('test:session', null);
  if (!s || s.armedAt || s.ended) return s;
  const trades = (getDb().prepare('SELECT COUNT(*) c FROM trades').get() as { c: number }).c;
  if (trades > 0) return s;
  const now = Date.now();
  const next = { ...s, armedAt: now, endsAt: now + (s.durationHours ?? 72) * 3600_000 };
  kvSet('test:session', next);
  return next;
}

/** Ends the test after its duration: pauses new entries once (open positions keep being managed). */
export function startSessionTimer() {
  const t = setInterval(() => {
    if (isSuperseded()) return;
    const s = kvGet<TestSession | null>('test:session', null);
    if (!s?.endsAt || s.ended || Date.now() < s.endsAt) return;
    kvSet('test:session', { ...s, ended: true });
    if (engine.running) engine.pause();
    notify('warn', 'Test zakończony', `Minęło ${s.durationHours ?? 72} h sesji ${s.id}. Nowe wejścia wstrzymane; wyniki zostają w historii.`);
  }, 60_000);
  t.unref();
}
