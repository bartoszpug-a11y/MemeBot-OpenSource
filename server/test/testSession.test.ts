import { describe, expect, it } from 'vitest';
import { closeDb, getDb, openDb } from '../src/core/db.js';
import { dumpState, loadState } from '../src/infra/stateBackup.js';
import { insights } from '../src/intel/insights.js';
import { engine } from '../src/trading/engine.js';
import { getSettings, resetSettingsCache, updateSettings } from '../src/trading/settings.js';
import { archivedClosed, currentSession, listArchives, startNewTest } from '../src/trading/testSession.js';
import { analysis, security, token } from './fixtures.js';

const count = (t: string) => (getDb().prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;

describe('new paper test (reset with archive)', () => {
  it('archives the old results and starts from a clean $200 portfolio that survives a backup restore', async () => {
    closeDb();
    openDb(':memory:');
    resetSettingsCache();
    updateSettings({ chains: { solana: true, base: true, ethereum: false, bsc: false } });
    engine.load();
    engine.resume();
    const prim = getSettings().primaryStrategy;

    // Some history: one position opened and closed, plus notifications.
    await engine.consider(token(), security(), analysis(), 0);
    expect(engine.openFor(prim)).toHaveLength(1);
    await engine.emergencyStop();
    engine.resume();
    expect(engine.summary(prim).closedPositions).toBe(1);
    expect(count('trades')).toBeGreaterThan(0);
    expect(count('notifications')).toBeGreaterThan(0);

    const r = await startNewTest({ capital: 200, durationHours: 72, maxOpenPositions: 5 });
    expect(engine.running).toBe(false); // new test waits for a manual start
    expect(getSettings().maxOpenPositions).toBe(5);
    expect(r.session.id).toMatch(/^s-\d{8}-\d{4}-[0-9a-f]{6}$/);
    expect(r.session.endsAt! - r.session.startedAt).toBe(72 * 3600_000);
    expect(r.archived).not.toBeNull();
    const s = engine.summary(prim);
    expect(s.startingCapital).toBe(200);
    expect(s.cash).toBe(200);
    expect(s.equity).toBe(200);
    expect(s.totalPnl).toBe(0);
    expect(s.todayPnl).toBe(0);
    expect(s.winRate).toBe(0);
    expect(s.openPositions).toBe(0);
    expect(s.closedPositions).toBe(0);
    expect(count('positions')).toBe(0);
    expect(count('trades')).toBe(0);
    expect(count('notifications')).toBe(1); // only "Nowy test paper tradingu"
    expect(currentSession().startCapital).toBe(200);

    // The archive keeps the old results for self-analysis.
    expect(listArchives()).toHaveLength(1);
    expect(listArchives()[0].strategies[prim].closedPositions).toBe(1);
    expect(archivedClosed(prim)).toHaveLength(1);
    const ins = insights(prim);
    expect(ins.currentClosed).toBe(0);
    expect(ins.archivedClosed).toBe(1);

    // A snapshot taken after the reset restores the NEW balance, with the archive.
    const snap = dumpState();
    closeDb();
    openDb(':memory:');
    loadState(snap);
    engine.load();
    const s2 = engine.summary(prim);
    expect(engine.running).toBe(false); // pause survives restore
    expect(currentSession().id).toBe(r.session.id);
    expect(s2.cash).toBe(200);
    expect(s2.closedPositions).toBe(0);
    expect(listArchives()).toHaveLength(1);
    closeDb();
  });
});
