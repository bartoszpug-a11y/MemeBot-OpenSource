import { describe, expect, it } from 'vitest';
import { closeDb, getDb, kvGet, kvSet, openDb } from '../src/core/db.js';
import { dumpState, loadState } from '../src/infra/stateBackup.js';

describe('state snapshot (ephemeral-disk hosts)', () => {
  it('round-trips wallet, positions, trades and equity into a fresh DB', () => {
    closeDb();
    openDb(':memory:');
    const db = getDb();
    kvSet('portfolio:balanced', { cash: 123.45, wins: 3 });
    db.prepare('INSERT INTO positions(id,strategy,status,data,opened_at) VALUES(?,?,?,?,?)').run('p1', 'balanced', 'open', '{"id":"p1"}', 1);
    db.prepare('INSERT INTO trades(id,strategy,position_id,time,data) VALUES(?,?,?,?,?)').run('t1', 'balanced', 'p1', 2, '{"id":"t1"}');
    for (let i = 0; i < 5; i++) db.prepare('INSERT INTO equity(strategy,t,equity,cash,pnl) VALUES(?,?,?,?,?)').run('balanced', i, 200 + i, 200, i);
    db.prepare("INSERT INTO price_ticks(key,t,price,liq,mc) VALUES('x',1,1,1,1)").run();
    const snap = dumpState();
    closeDb();

    openDb(':memory:');
    loadState(snap);
    const d2 = getDb();
    expect(kvGet('portfolio:balanced', null)).toEqual({ cash: 123.45, wins: 3 });
    expect((d2.prepare('SELECT COUNT(*) c FROM positions').get() as { c: number }).c).toBe(1);
    expect((d2.prepare('SELECT COUNT(*) c FROM trades').get() as { c: number }).c).toBe(1);
    expect((d2.prepare('SELECT COUNT(*) c FROM equity').get() as { c: number }).c).toBe(5);
    // bulky market data is intentionally not part of the snapshot
    expect((d2.prepare('SELECT COUNT(*) c FROM price_ticks').get() as { c: number }).c).toBe(0);
    closeDb();
  });
});
