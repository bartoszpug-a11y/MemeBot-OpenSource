import { beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db.js';
import type { SecurityCheck } from '../src/core/types.js';
import { evaluateBot1 } from '../src/trading/bot1.js';
import { TradingEngine } from '../src/trading/engine.js';
import { applyBot1Preset, getSettings, resetSettingsCache } from '../src/trading/settings.js';
import { analysis, security, token } from './fixtures.js';

const MINT = 'So1anaMint22222222222222222222222222222222';
const checks: SecurityCheck[] = ['mint', 'freeze', 'top10', 'liq', 'insiders', 'lplock'].map((id) => ({ id, label: id, status: 'pass', detail: 'ok', penalty: 0 }));
const tok = token({ chain: 'solana', address: MINT, priceUsd: 0.001, liquidityUsd: 80_000, volume1h: 150_000, volume5m: 20_000, priceChange5m: 10, priceChange1h: 40, buys5m: 80, sells5m: 30, buys1h: 700, sells1h: 350 });
const sec = security({ chain: 'solana', address: MINT, score: 90, checks, liquidity: { usd: 80_000, lpLockedPct: 100 }, top10Pct: 15, topHolders: [{ address: 'a', pct: 3 }] });
const prices = (price: number, liq = 80_000) => new Map([[MINT, { price, liquidityUsd: liq }]]);
let eng: TradingEngine;

beforeAll(() => {
  process.env.ENTRY_GAP_SEC = '0';
  openDb(':memory:');
  resetSettingsCache();
  applyBot1Preset();
  eng = new TradingEngine();
  eng.load();
});

describe('TradingEngine with BOT 1 (paper, CPMM model, no network)', () => {
  it('does nothing while paused', async () => {
    const b = evaluateBot1(tok, sec, { tracked: 30, buys: 2, sells: 0, monitoring: true });
    await eng.consider(tok, sec, analysis({ chain: 'solana', address: MINT, bot1: b }), 2);
    expect(eng.openFor('bot1')).toHaveLength(0);
  });

  it('opens with the BOT 1 size, exit plan and recorded entry reason incl. fees and slippage', async () => {
    eng.resume();
    const b = evaluateBot1(tok, sec, { tracked: 30, buys: 2, sells: 0, monitoring: true });
    expect(b.decision).toBe('buy');
    await eng.consider(tok, sec, analysis({ chain: 'solana', address: MINT, bot1: b }), 2);
    const [p] = eng.openFor('bot1');
    expect(p).toBeDefined();
    expect(p.sizeUsd).toBe(b.sizeUsd);
    expect(p.sizeUsd).toBeLessThanOrEqual(20);
    expect(p.exitPlan?.stopLossPct).toBe(b.exitPlan.stopLossPct);
    expect(p.stopLossPrice).toBeCloseTo(p.entryPrice * (1 - b.exitPlan.stopLossPct / 100), 10);
    expect(p.bot1Score).toBe(b.score);
    expect(p.entryReason).toMatch(/BOT 1: ocena/);
    const [buy] = eng.listTrades('bot1');
    expect(buy.feeUsd).toBeGreaterThan(0);
    expect(buy.slippagePct).toBeGreaterThan(0);
    expect(buy.reason).toBe(p.entryReason);
  });

  it('skips tokens BOT 1 did not approve', async () => {
    const other = { ...tok, address: 'So1anaMint33333333333333333333333333333333' };
    const b = evaluateBot1(other, { ...sec, checks: [] }, { tracked: 30, buys: 2, sells: 0, monitoring: true });
    await eng.consider(other, sec, analysis({ chain: 'solana', address: other.address, bot1: b }), 2);
    expect(eng.openFor('bot1').some((p) => p.address === other.address)).toBe(false);
  });

  it('ignores a single bad tick below the stop, then stops out on confirmation with a recorded exit reason', async () => {
    const [p] = eng.openFor('bot1');
    const below = p.entryPrice * (1 - (p.exitPlan!.stopLossPct + 3) / 100);
    await eng.onPrices(prices(below), () => tok);
    expect(eng.openFor('bot1')).toHaveLength(1); // first tick: pending only
    await eng.onPrices(prices(p.entryPrice), () => tok);
    expect(eng.openFor('bot1')[0].stopPendingAt).toBeUndefined(); // recovered: pending cleared
    await eng.onPrices(prices(below), () => tok);
    expect(eng.openFor('bot1')).toHaveLength(1);
    await eng.onPrices(prices(below), () => tok);
    expect(eng.openFor('bot1')).toHaveLength(0);
    const [closed] = eng.listPositions('closed', 'bot1');
    expect(closed.exitReason).toMatch(/Stop loss|Płynność/);
    expect(closed.realizedPnlUsd).toBeLessThan(0);
  });

  it('blocks new entries after the 10 USD daily loss', async () => {
    const pf = eng.portfolios.get('bot1')!;
    expect(getSettings().dailyMaxLossUsd).toBe(10);
    pf.dayStartEquity = eng.summary('bot1').equity + 11; // simulate -11 USD today
    await eng.onPrices(new Map(), () => undefined);
    expect(pf.dailyLimitHit).toBe(true);
    const fresh = { ...tok, address: 'So1anaMint44444444444444444444444444444444' };
    const b = evaluateBot1(fresh, sec, { tracked: 30, buys: 2, sells: 0, monitoring: true });
    await eng.consider(fresh, sec, analysis({ chain: 'solana', address: fresh.address, bot1: b }), 2);
    expect(eng.openFor('bot1')).toHaveLength(0);
  });
});
