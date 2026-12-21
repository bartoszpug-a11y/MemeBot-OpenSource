import { beforeAll, describe, expect, it } from 'vitest';
import * as webpush from 'web-push';
import { openDb, kvGet, kvSet } from '../src/core/db.js';
import type { SecurityCheck, SecurityReport } from '../src/core/types.js';
import { BOT1_SIZES, bot1ExitSignal, evaluateBot1, exitPlanFor, missingKeySecurity, type SmartInput } from '../src/trading/bot1.js';
import { evaluateExit } from '../src/trading/rules.js';
import { applyBot1Preset, getSettings, resetSettingsCache, strategyParams } from '../src/trading/settings.js';
import { vapidFromSecret } from '../src/infra/push.js';
import { dumpState } from '../src/infra/stateBackup.js';
import { gunzipSync } from 'node:zlib';
import { position, security, token } from './fixtures.js';

const MINT = 'So1anaMint11111111111111111111111111111111';
const pass = (id: string): SecurityCheck => ({ id, label: id, status: 'pass', detail: 'ok', penalty: 0 });
const keyChecks = ['mint', 'freeze', 'top10', 'liq', 'insiders', 'devbal', 'snipers', 'bundle', 'lplock'].map(pass);
const sec = (over: Partial<SecurityReport> = {}) => security({ chain: 'solana', address: MINT, score: 88, checks: keyChecks, liquidity: { usd: 60_000, lpLockedPct: 100 }, top10Pct: 18, topHolders: [{ address: 'x', pct: 4 }], ...over });
const tok = (over = {}) =>
  token({ chain: 'solana', address: MINT, liquidityUsd: 60_000, marketCap: 400_000, volume1h: 120_000, volume5m: 18_000, priceChange5m: 12, priceChange1h: 45, buys5m: 70, sells5m: 30, buys1h: 600, sells1h: 380, ...over });
const smart = (over: Partial<SmartInput> = {}): SmartInput => ({ tracked: 40, buys: 2, sells: 0, monitoring: true, ...over });

describe('BOT 1 scoring', () => {
  it('buys a strong, safe, smart-money confirmed setup with 5–20 USD and explains why', () => {
    const e = evaluateBot1(tok(), sec(), smart());
    expect(e.decision).toBe('buy');
    expect(e.score).toBeGreaterThanOrEqual(70);
    expect(e.score).toBeLessThanOrEqual(100);
    expect(BOT1_SIZES).toContain(e.sizeUsd);
    expect(e.sizeUsd).toBeLessThanOrEqual(20);
    expect(e.entryReason).toMatch(/BOT 1: ocena \d+\/100/);
    expect(e.entryReason).toMatch(/SL -\d+%/);
    expect(e.components).toHaveLength(7);
  });

  it('never buys when key security data is missing', () => {
    const s = sec({ checks: keyChecks.map((c) => (c.id === 'insiders' ? { ...c, status: 'unknown' as const } : c)) });
    expect(missingKeySecurity(s)).toEqual(['powiązane portfele (RugCheck)']);
    const e = evaluateBot1(tok(), s, smart());
    expect(e.decision).not.toBe('buy');
    expect(e.blockers.join()).toMatch(/Brak kluczowych danych bezpieczeństwa/);
    const noChecks = evaluateBot1(tok(), sec({ checks: [] }), smart());
    expect(noChecks.decision).not.toBe('buy');
  });

  it('does not invent smart money: without monitored wallets the component is "brak danych" and excluded', () => {
    const e = evaluateBot1(tok(), sec(), smart({ tracked: 0, buys: 0, monitoring: false }));
    const c = e.components.find((x) => x.id === 'smart')!;
    expect(c.score).toBeNull();
    expect(c.note).toMatch(/brak danych/);
    expect(e.confidence).toBeLessThan(1);
  });

  it('blocks hard fails, dev selling, sell pressure, overheated candles and smart-money selling', () => {
    expect(evaluateBot1(tok(), sec({ hardFail: true }), smart()).decision).not.toBe('buy');
    expect(evaluateBot1(tok(), sec({ checks: [...keyChecks, { id: 'devsold', label: 'Dev', status: 'warn', detail: 'sprzedaje', penalty: 10 }] }), smart()).blockers).toContain('Deweloper sprzedaje');
    expect(evaluateBot1(tok({ buys5m: 20, sells5m: 80, buys1h: 200, sells1h: 600 }), sec(), smart()).decision).not.toBe('buy');
    expect(evaluateBot1(tok({ priceChange5m: 120 }), sec(), smart()).blockers.join()).toMatch(/Przegrzanie/);
    expect(evaluateBot1(tok(), sec(), smart({ buys: 1, sells: 2 })).blockers.join()).toMatch(/smart money sprzedają/);
    expect(evaluateBot1(tok({ chain: 'base' }), sec({ chain: 'base' }), smart()).decision).not.toBe('buy');
  });

  it('blocks pools with unlocked LP and inconsistent liquidity data (cases from the live test)', () => {
    const unlocked = evaluateBot1(tok(), sec({ liquidity: { usd: 60_000, lpLockedPct: 0 } }), smart());
    expect(unlocked.decision).not.toBe('buy');
    expect(unlocked.blockers.join()).toMatch(/LP zablokowane tylko w 0%/);
    const noLp = evaluateBot1(tok(), sec({ liquidity: { usd: 60_000 } }), smart());
    expect(noLp.blockers).toContain('Brak danych o blokadzie LP');
    const curve = evaluateBot1(tok({ onBondingCurve: true }), sec({ liquidity: {} }), smart());
    expect(curve.blockers.join()).not.toMatch(/LP/); // bonding curve: liquidity held by the contract
    const bogus = evaluateBot1(tok({ liquidityUsd: 49_677_862, marketCap: 5_857 }), sec({ liquidity: { usd: 49_677_862, lpLockedPct: 100 } }), smart());
    expect(bogus.blockers.join()).toMatch(/Niespójne dane/);
  });

  it('requires momentum or smart money and caps risky sizes', () => {
    const flat = evaluateBot1(tok({ priceChange5m: 0.5, priceChange1h: 2, buys5m: 52, sells5m: 48, buys1h: 400, sells1h: 390 }), sec(), smart({ buys: 0 }));
    expect(flat.decision).not.toBe('buy');
    const curve = evaluateBot1(tok({ onBondingCurve: true }), sec(), smart({ buys: 3 }));
    if (curve.decision === 'buy') expect(curve.sizeUsd).toBeLessThanOrEqual(10);
    const thin = evaluateBot1(tok({ liquidityUsd: 6_000, volume1h: 15_000, volume5m: 2_500 }), sec({ liquidity: { usd: 6_000, lpLockedPct: 100 } }), smart({ buys: 3 }));
    expect(thin.decision).toBe('buy');
    expect(thin.sizeUsd).toBeLessThanOrEqual(15); // ≤ 0.25% of the pool
  });

  it('builds an adaptive exit plan: wider stop and higher targets for volatile tokens', () => {
    const calm = exitPlanFor(tok({ priceChange5m: 3, priceChange1h: 6 }), 75);
    const wild = exitPlanFor(tok({ priceChange5m: 45, priceChange1h: 150 }), 75);
    expect(calm.stopLossPct).toBeGreaterThanOrEqual(12);
    expect(wild.stopLossPct).toBeGreaterThan(calm.stopLossPct);
    expect(wild.stopLossPct).toBeLessThanOrEqual(30);
    expect(wild.takeProfits[0].pct).toBeGreaterThan(calm.takeProfits[0].pct);
    expect(calm.takeProfits[1].pct).toBeGreaterThan(calm.takeProfits[0].pct);
  });

  it('exits on momentum fade and smart-money selling, once each', () => {
    const p = position({ entryPrice: 1, currentPrice: 1.3, exitPlan: exitPlanFor(tok(), 80), bot1Flags: [] });
    const fade = bot1ExitSignal(p, tok({ buys5m: 10, sells5m: 40 }), 0);
    expect(fade?.fraction).toBe(0.5);
    expect(fade?.reason).toMatch(/Momentum słabnie/);
    expect(bot1ExitSignal({ ...p, bot1Flags: ['fade'] }, tok({ buys5m: 10, sells5m: 40 }), 0)).toBeNull();
    const sm = bot1ExitSignal({ ...p, currentPrice: 0.9 }, tok(), 2);
    expect(sm?.fraction).toBe(1);
    expect(sm?.reason).toMatch(/Smart money sprzedaje/);
  });
});

describe('BOT 1 simulation (synthetic price paths – checks mechanics, not a profit forecast)', () => {
  // Deterministic PRNG so the test is reproducible.
  let seed = 42;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);

  it('stop loss caps the loss per position and the ladder takes partial profits', () => {
    const plan = exitPlanFor(tok(), 80);
    let worst = 0;
    let tpHits = 0;
    for (let run = 0; run < 300; run++) {
      const p = position({ entryPrice: 1, currentPrice: 1, peakPrice: 1, stopLossPrice: 1 - plan.stopLossPct / 100, exitPlan: plan, takeProfits: plan.takeProfits.map((t) => ({ ...t, done: false })), initialTokenAmount: 10, tokenAmount: 10 });
      let price = 1;
      const rug = rnd() < 0.15;
      for (let step = 0; step < 240 && p.tokenAmount > 1e-9; step++) {
        price *= rug && step === 30 ? 0.3 : Math.exp((rnd() - 0.48) * 0.08);
        const r = evaluateExit(p, price, p.openedAt + step * 15_000, plan);
        p.stopLossPrice = r.stopLossPrice;
        p.trailingActive = r.trailingActive;
        p.peakPrice = r.peakPrice;
        for (const a of r.actions) {
          if (a.tpIndex !== undefined) {
            p.takeProfits[a.tpIndex].done = true;
            tpHits++;
          }
          p.tokenAmount -= p.tokenAmount * a.fraction;
          if (a.tpIndex === undefined) worst = Math.min(worst, price - 1);
        }
      }
    }
    expect(tpHits).toBeGreaterThan(0);
    // a gap down (rug candle) can fill below the stop; without a gap the loss stays near the stop
    expect(worst).toBeGreaterThan(-0.75);
  });
});

describe('BOT 1 settings and secrets', () => {
  beforeAll(() => {
    openDb(':memory:');
    resetSettingsCache();
  });

  it('applies the BOT 1 preset once: 5–20 USD, max 5 open, daily loss 10 USD, Solana only', () => {
    kvSet('bot', { killSwitch: false, running: false });
    expect(applyBot1Preset()).toBe(true);
    const s = getSettings();
    expect(s.primaryStrategy).toBe('bot1');
    expect(s.positionSizes).toEqual([5, 10, 15, 20]);
    expect(s.maxPositionUsd).toBe(20);
    expect(s.maxOpenPositions).toBe(5);
    expect(s.dailyMaxLossUsd).toBe(10);
    expect(s.chains).toEqual({ solana: true, base: false, ethereum: false, bsc: false });
    expect(strategyParams('bot1').maxOpenPositions).toBe(5);
    expect(applyBot1Preset()).toBe(false); // never re-applied over later user changes
    expect(kvGet('bot', null)).toEqual({ killSwitch: false, running: false }); // stays paused
  });

  it('derives a valid VAPID key pair from VAPID_SECRET and never backs up the private key', () => {
    const k = vapidFromSecret('a-long-random-phrase-for-tests-123');
    expect(Buffer.from(k.publicKey, 'base64url')).toHaveLength(65);
    expect(Buffer.from(k.privateKey, 'base64url')).toHaveLength(32);
    expect(() => webpush.setVapidDetails('mailto:test@example.invalid', k.publicKey, k.privateKey)).not.toThrow();
    expect(vapidFromSecret('a-long-random-phrase-for-tests-123')).toEqual(k); // stable across restarts
    kvSet('vapid', { publicKey: 'pub', privateKey: 'SECRET-PRIVATE' });
    const dump = gunzipSync(dumpState({})).toString();
    expect(dump).not.toContain('SECRET-PRIVATE');
  });
});
