import { describe, expect, it } from 'vitest';
import { cpmmBuy, cpmmSell } from '../src/trading/broker.js';

describe('CPMM model', () => {
  it('price impact grows with trade size', () => {
    const a = cpmmBuy(10, 50_000, 1, 0.3, 0);
    const b = cpmmBuy(100, 50_000, 1, 0.3, 0);
    const c = cpmmBuy(1000, 50_000, 1, 0.3, 0);
    expect(a.impactPct).toBeLessThan(b.impactPct);
    expect(b.impactPct).toBeLessThan(c.impactPct);
    const s1 = cpmmSell(10, 50_000, 1, 0.3, 0);
    const s2 = cpmmSell(1000, 50_000, 1, 0.3, 0);
    expect(s1.impactPct).toBeLessThan(s2.impactPct);
  });
  it('impact is lower with more liquidity', () => {
    expect(cpmmBuy(30, 1_000_000, 1, 0.3, 0).impactPct).toBeLessThan(cpmmBuy(30, 10_000, 1, 0.3, 0).impactPct);
  });
  it('round trip at constant price loses fees, impact and tax', () => {
    const buy = cpmmBuy(30, 20_000, 0.01, 0.3, 0);
    const sell = cpmmSell(buy.tokens, 20_000, 0.01, 0.3, 0);
    expect(sell.usdOut).toBeLessThan(30);
    const taxed = cpmmSell(cpmmBuy(30, 20_000, 0.01, 0.3, 5).tokens, 20_000, 0.01, 0.3, 5);
    expect(taxed.usdOut).toBeLessThan(sell.usdOut);
  });
});
