import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, openDb } from '../src/core/db.js';
import { TradingEngine } from '../src/trading/engine.js';
import { getSettings, resetSettingsCache, updateSettings } from '../src/trading/settings.js';
import { analysis, security, token } from './fixtures.js';

const ADDR = '0x1111111111111111111111111111111111111111';
let eng: TradingEngine;

beforeAll(() => {
  openDb(':memory:');
  resetSettingsCache();
  updateSettings({ chains: { solana: true, base: true, ethereum: false, bsc: false } });
  eng = new TradingEngine();
  eng.load();
  expect(eng.running).toBe(false); // never trades until started manually
  eng.resume();
});

const prices = (price: number, liq = 100_000) => new Map([[ADDR, { price, liquidityUsd: liq }]]);
const lookup = () => undefined;

function equityConsistent(strategy: string) {
  const s = eng.summary(strategy);
  const open = eng.openFor(strategy);
  const value = open.reduce((a, p) => a + p.tokenAmount * p.currentPrice, 0);
  expect(s.equity).toBeCloseTo(s.cash + value, 3);
  return s;
}

describe('TradingEngine (paper, CPMM model, no network)', () => {
  it('opens a position with spec sizing and fees', async () => {
    await eng.consider(token(), security(), analysis(), 0);
    const prim = getSettings().primaryStrategy;
    const open = eng.openFor(prim);
    expect(open).toHaveLength(1);
    const p = open[0];
    expect(p.sizeUsd).toBe(30);
    expect(p.entryPrice).toBeGreaterThan(0.001); // slippage + fees make entry worse than market
    expect(p.feesUsd).toBeGreaterThan(0);
    const s = equityConsistent(prim);
    expect(s.cash).toBeCloseTo(170, 6);
    // smart-money strategy must not have entered (no smart money buys)
    expect(eng.openFor('smart-money')).toHaveLength(0);
    // buy trade recorded
    expect(eng.listTrades(prim).filter((t) => t.side === 'buy')).toHaveLength(1);
  });

  it('does not double-enter the same token', async () => {
    await eng.consider(token(), security(), analysis(), 0);
    expect(eng.openFor(getSettings().primaryStrategy)).toHaveLength(1);
  });

  it('takes partial profit at +60%', async () => {
    const prim = getSettings().primaryStrategy;
    await eng.onPrices(prices(0.0016), lookup);
    const p = eng.openFor(prim)[0];
    expect(p.takeProfits[0].done).toBe(true);
    expect(p.tokenAmount / p.initialTokenAmount).toBeCloseTo(0.6, 3);
    expect(p.realizedPnlUsd).toBeGreaterThan(0);
    const sells = eng.listTrades(prim).filter((t) => t.side === 'sell');
    expect(sells).toHaveLength(1);
    expect(sells[0].pnlUsd!).toBeGreaterThan(0);
    equityConsistent(prim);
  });

  it('closes on price collapse (break-even stop) and books win/loss', async () => {
    const prim = getSettings().primaryStrategy;
    await eng.onPrices(prices(0.0009), lookup);
    expect(eng.openFor(prim)).toHaveLength(0);
    const closed = eng.listPositions('closed', prim);
    expect(closed).toHaveLength(1);
    expect(closed[0].exitReason).toBeTruthy();
    const s = equityConsistent(prim);
    expect(s.wins + s.losses).toBe(1);
    expect(s.openPositions).toBe(0);
    // PnL accounting: realized = equity - start
    expect(s.realizedPnl).toBeCloseTo(s.equity - s.startingCapital, 3);
  });

  it('liquidity collapse triggers exit', async () => {
    const t2 = token({ address: '0x2222222222222222222222222222222222222222' });
    await eng.consider(t2, security({ address: t2.address }), analysis({ address: t2.address }), 0);
    const prim = getSettings().primaryStrategy;
    expect(eng.openFor(prim).some((p) => p.address === t2.address)).toBe(true);
    await eng.onPrices(new Map([[t2.address, { price: 0.001, liquidityUsd: 20_000 }]]), lookup);
    expect(eng.openFor(prim).some((p) => p.address === t2.address)).toBe(false);
  });

  it('emergency stop closes everything and blocks new entries', async () => {
    const t3 = token({ address: '0x3333333333333333333333333333333333333333' });
    await eng.consider(t3, security({ address: t3.address }), analysis({ address: t3.address }), 0);
    expect(eng.positions.size).toBeGreaterThan(0);
    const n = await eng.emergencyStop();
    expect(n).toBeGreaterThan(0);
    expect(eng.positions.size).toBe(0);
    expect(eng.killSwitch).toBe(true);
    const t4 = token({ address: '0x4444444444444444444444444444444444444444' });
    await eng.consider(t4, security({ address: t4.address }), analysis({ address: t4.address }), 0);
    expect(eng.positions.size).toBe(0);
    eng.resume();
    expect(eng.killSwitch).toBe(false);
  });

  it('reset wallet restores starting capital', () => {
    eng.resetWallet(200);
    const s = eng.summary(getSettings().primaryStrategy);
    expect(s.equity).toBe(200);
    expect(s.cash).toBe(200);
    expect(s.wins + s.losses).toBe(0);
    expect((getDb().prepare('SELECT COUNT(*) c FROM trades').get() as { c: number }).c).toBe(0);
  });

  it('state survives restart (persistence)', async () => {
    const t5 = token({ address: '0x5555555555555555555555555555555555555555' });
    await eng.consider(t5, security({ address: t5.address }), analysis({ address: t5.address }), 0);
    const before = eng.summary(getSettings().primaryStrategy);
    const eng2 = new TradingEngine();
    eng2.load();
    const after = eng2.summary(getSettings().primaryStrategy);
    expect(after.cash).toBeCloseTo(before.cash, 6);
    expect(after.openPositions).toBe(before.openPositions);
  });
});
