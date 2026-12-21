import { kvGet, kvSet } from '../core/db.js';
import type { Settings, StrategyDef, StrategyParams } from '../core/types.js';

export const DEFAULT_SETTINGS: Settings = {
  chains: { solana: true, base: false, ethereum: false, bsc: false },
  autoTrade: true,
  primaryStrategy: 'balanced',
  positionSizes: [5, 10, 15, 20, 30],
  maxPositionUsd: 30,
  maxOpenPositions: 6,
  maxExposureUsd: 120,
  dailyMaxLossUsd: 40,
  minSecurityScore: 65,
  minAiScore: 62,
  minLiquidityUsd: 8000,
  maxTokenAgeMin: 24 * 60,
  allowBondingCurve: true,
  stopLossPct: 25,
  trailingStopPct: 22,
  takeProfits: [
    { pct: 50, sellFraction: 0.4 },
    { pct: 120, sellFraction: 0.3 },
  ],
  timeStopMin: 60,
  slippageBps: 300,
  priorityFeeSol: 0.0003,
  evmGasUsd: { base: 0.05, ethereum: 3, bsc: 0.15 },
  reentryCooldownMin: 120,
  telegramAlerts: true,
  llmEnabled: true,
};

export const STRATEGIES: StrategyDef[] = [
  {
    id: 'bot1',
    name: 'BOT 1 – Smart Money & Momentum',
    description:
      'Solana. Ocena 0–100: smart money, deweloper i insiderzy, wolumen i płynność, kupno/sprzedaż, koncentracja, ryzyko rug pulla, momentum. Pozycje 5–20 USD, adaptacyjny SL i dynamiczny TP liczone dla każdej pozycji. Nie kupuje bez kluczowych danych bezpieczeństwa.',
    params: { minSecurityScore: 60, minAiScore: 70, minLiquidityUsd: 5000, stopLossPct: 20, trailingStopPct: 18, takeProfits: [ { pct: 35, sellFraction: 0.35 }, { pct: 80, sellFraction: 0.3 } ], timeStopMin: 45, requireSmartMoney: false, sizeMultiplier: 1, maxOpenPositions: 5 },
  },
  {
    id: 'balanced',
    name: 'Balanced',
    description: 'Domyślna: bezpieczeństwo ≥65, umiarkowane SL/TP, trailing stop.',
    params: { minSecurityScore: 65, minAiScore: 62, minLiquidityUsd: 8000, stopLossPct: 25, trailingStopPct: 22, takeProfits: DEFAULT_SETTINGS.takeProfits, timeStopMin: 60, requireSmartMoney: false, sizeMultiplier: 1, maxOpenPositions: 6 },
  },
  {
    id: 'conservative',
    name: 'Conservative',
    description: 'Tylko tokeny o wysokim wyniku bezpieczeństwa i płynności, ciaśniejszy SL, szybsze realizacje zysku.',
    params: { minSecurityScore: 78, minAiScore: 70, minLiquidityUsd: 25000, stopLossPct: 15, trailingStopPct: 14, takeProfits: [ { pct: 30, sellFraction: 0.5 }, { pct: 70, sellFraction: 0.3 } ], timeStopMin: 45, requireSmartMoney: false, sizeMultiplier: 0.75, maxOpenPositions: 5 },
  },
  {
    id: 'aggressive',
    name: 'Aggressive',
    description: 'Wcześniejsze wejścia (także bonding curve), szerszy SL, większe cele.',
    params: { minSecurityScore: 55, minAiScore: 55, minLiquidityUsd: 3000, stopLossPct: 35, trailingStopPct: 30, takeProfits: [ { pct: 100, sellFraction: 0.4 }, { pct: 300, sellFraction: 0.3 } ], timeStopMin: 90, requireSmartMoney: false, sizeMultiplier: 1, maxOpenPositions: 8 },
  },
  {
    id: 'smart-money',
    name: 'Smart money',
    description: 'Kupuje tylko gdy śledzony skuteczny portfel kupił ten sam token.',
    params: { minSecurityScore: 60, minAiScore: 50, minLiquidityUsd: 5000, stopLossPct: 25, trailingStopPct: 22, takeProfits: DEFAULT_SETTINGS.takeProfits, timeStopMin: 60, requireSmartMoney: true, sizeMultiplier: 1, maxOpenPositions: 6 },
  },
];

let cache: Settings | null = null;

export function getSettings(): Settings {
  if (!cache) {
    const stored = kvGet<Partial<Settings>>('settings', {});
    cache = { ...DEFAULT_SETTINGS, ...stored, chains: { ...DEFAULT_SETTINGS.chains, ...(stored.chains ?? {}) }, evmGasUsd: { ...DEFAULT_SETTINGS.evmGasUsd, ...(stored.evmGasUsd ?? {}) } };
  }
  return cache;
}

const ALLOWED_SIZES = [5, 10, 15, 20, 30];

export function updateSettings(patch: Partial<Settings>): Settings {
  const s = { ...getSettings(), ...patch } as Settings;
  if (patch.chains) s.chains = { ...getSettings().chains, ...patch.chains };
  // Hard guard rails from the spec: max 30 USD per trade, sizes from the allowed set.
  s.maxPositionUsd = Math.min(30, Math.max(5, Number(s.maxPositionUsd) || 30));
  s.positionSizes = [...new Set((s.positionSizes ?? ALLOWED_SIZES).map(Number).filter((x) => ALLOWED_SIZES.includes(x) && x <= s.maxPositionUsd))].sort((a, b) => a - b);
  if (!s.positionSizes.length) s.positionSizes = [5];
  s.stopLossPct = Math.min(90, Math.max(3, Number(s.stopLossPct)));
  s.trailingStopPct = Math.min(90, Math.max(3, Number(s.trailingStopPct)));
  s.slippageBps = Math.min(5000, Math.max(10, Math.round(Number(s.slippageBps))));
  s.takeProfits = (s.takeProfits ?? []).filter((t) => t.pct > 0 && t.sellFraction > 0 && t.sellFraction <= 1).slice(0, 5);
  if (!STRATEGIES.some((x) => x.id === s.primaryStrategy)) s.primaryStrategy = 'balanced';
  cache = s;
  kvSet('settings', s);
  return s;
}

export function resetSettingsCache() {
  cache = null;
}

/** Params used by a strategy. The primary strategy takes its entry/exit params from user settings. */
export function strategyParams(id: string): StrategyParams {
  const def = STRATEGIES.find((s) => s.id === id) ?? STRATEGIES[0];
  const s = getSettings();
  // shadow strategies never exceed the global open-position limit
  if (id !== s.primaryStrategy) return { ...def.params, maxOpenPositions: Math.min(def.params.maxOpenPositions, s.maxOpenPositions) };
  return {
    ...def.params,
    minSecurityScore: s.minSecurityScore,
    minAiScore: s.minAiScore,
    minLiquidityUsd: s.minLiquidityUsd,
    stopLossPct: s.stopLossPct,
    trailingStopPct: s.trailingStopPct,
    takeProfits: s.takeProfits,
    timeStopMin: s.timeStopMin,
    maxOpenPositions: s.maxOpenPositions,
  };
}

/** BOT 1 risk limits from the spec: 200 USD, positions 5–20 USD, max 5 open, max daily loss 10 USD. */
export const BOT1_RISK: Partial<Settings> = {
  positionSizes: [5, 10, 15, 20],
  maxPositionUsd: 20,
  maxOpenPositions: 5,
  maxExposureUsd: 100,
  dailyMaxLossUsd: 10,
  chains: { solana: true, base: false, ethereum: false, bsc: false },
};

/** One-time switch to BOT 1 (keeps the portfolio, trades and the paused state untouched). */
export function applyBot1Preset(): boolean {
  if (kvGet<boolean>('preset:bot1', false)) return false;
  setPrimaryStrategy('bot1');
  kvSet('preset:bot1', true);
  return true;
}

export function setPrimaryStrategy(id: string): Settings {
  const def = STRATEGIES.find((x) => x.id === id);
  if (!def) throw new Error('unknown strategy');
  const p = def.params;
  return updateSettings({
    ...(id === 'bot1' ? BOT1_RISK : {}),
    primaryStrategy: id,
    minSecurityScore: p.minSecurityScore,
    minAiScore: p.minAiScore,
    minLiquidityUsd: p.minLiquidityUsd,
    stopLossPct: p.stopLossPct,
    trailingStopPct: p.trailingStopPct,
    takeProfits: p.takeProfits,
    timeStopMin: p.timeStopMin,
    maxOpenPositions: p.maxOpenPositions,
  });
}
