import type { AiAnalysis, Position, SecurityReport, StrategyParams, TokenRow } from '../src/core/types.js';

export function token(over: Partial<TokenRow> = {}): TokenRow {
  return {
    chain: 'base',
    address: '0x1111111111111111111111111111111111111111',
    symbol: 'TEST',
    name: 'Test Token',
    sources: ['test'],
    firstSeen: Date.now() - 10 * 60_000,
    pairCreatedAt: Date.now() - 10 * 60_000,
    priceUsd: 0.001,
    liquidityUsd: 100_000,
    marketCap: 500_000,
    priceChange5m: 2,
    securityScore: 90,
    aiScore: 90,
    status: 'watch',
    smartMoneyBuys: 0,
    updatedAt: Date.now(),
    ...over,
  };
}

export function security(over: Partial<SecurityReport> = {}): SecurityReport {
  return {
    chain: 'base',
    address: '0x1111111111111111111111111111111111111111',
    score: 90,
    verdict: 'safe',
    hardFail: false,
    checks: [],
    topHolders: [],
    top10Pct: 20,
    insiderNetworks: [],
    snipers: null,
    bundle: null,
    dev: {},
    liquidity: { usd: 100_000 },
    mintAuthority: null,
    freezeAuthority: null,
    buyTax: 0,
    sellTax: 0,
    sources: ['test'],
    bubblemapsUrl: '',
    checkedAt: Date.now(),
    ...over,
  };
}

export function analysis(over: Partial<AiAnalysis> = {}): AiAnalysis {
  return {
    chain: 'base',
    address: '0x1111111111111111111111111111111111111111',
    score: 90,
    confidence: 0.8,
    decision: 'buy',
    sizeUsd: 30,
    reasons: ['test reason'],
    risks: [],
    factors: [],
    narratives: [],
    suspicious: [],
    createdAt: Date.now(),
    ...over,
  };
}

export const params: StrategyParams = {
  minSecurityScore: 65,
  minAiScore: 62,
  minLiquidityUsd: 8000,
  stopLossPct: 25,
  trailingStopPct: 22,
  takeProfits: [
    { pct: 50, sellFraction: 0.4 },
    { pct: 120, sellFraction: 0.3 },
  ],
  timeStopMin: 60,
  requireSmartMoney: false,
  sizeMultiplier: 1,
  maxOpenPositions: 6,
};

export function position(over: Partial<Position> = {}): Position {
  return {
    id: 'p1',
    strategy: 'balanced',
    chain: 'solana',
    address: 'Mint111111111111111111111111111111111111111',
    symbol: 'P',
    name: 'P',
    status: 'open',
    openedAt: Date.now(),
    sizeUsd: 10,
    entryPrice: 1,
    currentPrice: 1,
    peakPrice: 1,
    initialTokenAmount: 10,
    tokenAmount: 10,
    costBasisUsd: 10,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    pnlPct: 0,
    stopLossPrice: 0.75,
    trailingActive: false,
    takeProfits: [
      { pct: 50, sellFraction: 0.4, done: false },
      { pct: 120, sellFraction: 0.3, done: false },
    ],
    feesUsd: 0,
    entryReason: '',
    securityScore: 90,
    aiScore: 90,
    confidence: 0.8,
    lastPriceAt: Date.now(),
    ...over,
  };
}
