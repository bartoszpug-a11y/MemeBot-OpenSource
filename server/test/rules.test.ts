import { describe, expect, it } from 'vitest';
import { ALLOWED_SIZES, entryBlockReason, evaluateExit, initialStop, pickSize } from '../src/trading/rules.js';
import { analysis, params, position, security, token } from './fixtures.js';

const ex = { stopLossPct: 25, trailingStopPct: 22, timeStopMin: 60 };

describe('pickSize', () => {
  it('never exceeds 30 and only returns allowed sizes', () => {
    for (let score = 0; score <= 100; score += 3)
      for (const sec of [40, 70, 80, 100])
        for (const mult of [0.5, 0.75, 1, 2, 5])
          for (const bc of [true, false]) {
            const s = pickSize(score, sec, [5, 10, 15, 20, 30, 50, 100], 1000, mult, bc);
            expect(s).toBeLessThanOrEqual(30);
            expect(ALLOWED_SIZES).toContain(s);
          }
  });
  it('scales with score and caps risky tokens', () => {
    expect(pickSize(90, 90, ALLOWED_SIZES, 30, 1)).toBe(30);
    expect(pickSize(60, 90, ALLOWED_SIZES, 30, 1)).toBe(5);
    expect(pickSize(90, 70, ALLOWED_SIZES, 30, 1)).toBe(10);
    expect(pickSize(90, 90, ALLOWED_SIZES, 30, 1, true)).toBe(10);
    expect(pickSize(90, 90, ALLOWED_SIZES, 15, 1)).toBe(15);
  });
});

describe('entryBlockReason', () => {
  const base = { token: token(), security: security(), analysis: analysis(), params, smartMoneyBuys: 0, allowBondingCurve: true, maxTokenAgeMin: 1440 };
  it('allows a good token', () => expect(entryBlockReason(base)).toBeNull());
  it('blocks hard fail', () => expect(entryBlockReason({ ...base, security: security({ hardFail: true }) })).toMatch(/Twarda/));
  it('blocks low security', () => expect(entryBlockReason({ ...base, security: security({ score: 40 }) })).toMatch(/Security/));
  it('blocks low ai score', () => expect(entryBlockReason({ ...base, analysis: analysis({ score: 10 }) })).toMatch(/AI score/));
  it('blocks non-buy decision', () => expect(entryBlockReason({ ...base, analysis: analysis({ decision: 'watch' }) })).toMatch(/AI/));
  it('blocks low liquidity', () => expect(entryBlockReason({ ...base, token: token({ liquidityUsd: 100 }) })).toMatch(/Płynność/));
  it('allows bonding curve with low liquidity when enabled', () =>
    expect(entryBlockReason({ ...base, token: token({ liquidityUsd: 100, onBondingCurve: true }) })).toBeNull());
  it('blocks bonding curve when disabled', () =>
    expect(entryBlockReason({ ...base, allowBondingCurve: false, token: token({ onBondingCurve: true }) })).toMatch(/Bonding/));
  it('blocks old tokens', () =>
    expect(entryBlockReason({ ...base, token: token({ pairCreatedAt: Date.now() - 3 * 86_400_000 }) })).toMatch(/stary/));
  it('requires smart money when strategy needs it', () => {
    const p = { ...params, requireSmartMoney: true };
    expect(entryBlockReason({ ...base, params: p })).toMatch(/smart money/);
    expect(entryBlockReason({ ...base, params: p, smartMoneyBuys: 2 })).toBeNull();
  });
});

describe('evaluateExit', () => {
  it('hits stop loss', () => {
    const r = evaluateExit(position(), 0.7, Date.now(), ex);
    expect(r.actions).toEqual([{ fraction: 1, reason: expect.stringMatching(/Stop loss/) }]);
  });
  it('holds between SL and TP', () => {
    expect(evaluateExit(position(), 1.2, Date.now(), ex).actions).toHaveLength(0);
  });
  it('TP ladder sells correct fractions of remaining', () => {
    const r = evaluateExit(position(), 2.3, Date.now(), ex); // +130% => both TPs
    expect(r.actions).toHaveLength(2);
    expect(r.actions[0].fraction).toBeCloseTo(0.4); // 40% of original from 100% remaining
    expect(r.actions[1].fraction).toBeCloseTo(0.3 / 0.6); // 30% of original from 60% remaining
    expect(r.actions.map((a) => a.tpIndex)).toEqual([0, 1]);
  });
  it('moves stop to break-even after TP1', () => {
    const p = position({ tokenAmount: 6, takeProfits: [{ pct: 50, sellFraction: 0.4, done: true }, { pct: 120, sellFraction: 0.3, done: false }], peakPrice: 1.5 });
    const r = evaluateExit(p, 1.3, Date.now(), ex);
    expect(r.stopLossPrice).toBeGreaterThanOrEqual(1.02);
    const r2 = evaluateExit({ ...p, stopLossPrice: r.stopLossPrice }, 1.0, Date.now(), ex);
    expect(r2.actions[0]).toMatchObject({ fraction: 1, reason: expect.stringMatching(/break-even|Trailing/) });
  });
  it('activates trailing stop and triggers from peak', () => {
    const p = position({ takeProfits: [] });
    const up = evaluateExit(p, 1.45, Date.now(), ex);
    expect(up.trailingActive).toBe(true);
    expect(up.stopLossPrice).toBeCloseTo(1.45 * 0.78);
    const down = evaluateExit({ ...p, ...up }, 1.1, Date.now(), ex);
    expect(down.actions[0]).toMatchObject({ fraction: 1, reason: expect.stringMatching(/Trailing/) });
  });
  it('time stop when flat after timeStopMin', () => {
    const p = position({ openedAt: Date.now() - 61 * 60_000 });
    expect(evaluateExit(p, 1.05, Date.now(), ex).actions[0].reason).toMatch(/Time stop/);
    expect(evaluateExit(p, 1.15, Date.now(), ex).actions).toHaveLength(0);
  });
  it('initial stop widens with volatility but is bounded', () => {
    expect(initialStop(1, 25, 0)).toBeCloseTo(0.75);
    expect(initialStop(1, 25, 200)).toBeCloseTo(0.65);
  });
});
