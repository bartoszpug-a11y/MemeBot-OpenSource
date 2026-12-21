// Pure decision rules (unit-tested): sizing, entry gate, dynamic SL/TP/trailing.
import type { AiAnalysis, Position, SecurityReport, StrategyParams, TokenRow } from '../core/types.js';

export const ALLOWED_SIZES = [5, 10, 15, 20, 30];

export function pickSize(score: number, securityScore: number, sizes: number[], maxUsd: number, multiplier: number, onBondingCurve?: boolean): number {
  let target = score >= 86 ? 30 : score >= 78 ? 20 : score >= 71 ? 15 : score >= 65 ? 10 : 5;
  if (securityScore < 75) target = Math.min(target, 10);
  if (onBondingCurve) target = Math.min(target, 10);
  target = target * multiplier;
  const allowed = sizes.filter((s) => ALLOWED_SIZES.includes(s) && s <= Math.min(maxUsd, 30)).sort((a, b) => a - b);
  if (!allowed.length) return 0;
  let pick = allowed[0];
  for (const s of allowed) if (s <= target) pick = s;
  return pick;
}

export interface EntryContext {
  token: TokenRow;
  security: SecurityReport;
  analysis: AiAnalysis;
  params: StrategyParams;
  smartMoneyBuys: number;
  allowBondingCurve: boolean;
  maxTokenAgeMin: number;
}

/** Returns null when entry allowed, otherwise reason (Polish, shown in UI). */
export function entryBlockReason(c: EntryContext): string | null {
  const { token, security, analysis, params } = c;
  if (security.hardFail) return 'Twarda blokada bezpieczeństwa';
  if (security.score < params.minSecurityScore) return `Security ${security.score} < ${params.minSecurityScore}`;
  if (analysis.score < params.minAiScore) return `AI score ${analysis.score} < ${params.minAiScore}`;
  if (analysis.decision !== 'buy') return 'AI: brak sygnału kupna';
  if ((token.liquidityUsd ?? 0) < params.minLiquidityUsd && !(token.onBondingCurve && c.allowBondingCurve)) return `Płynność < $${params.minLiquidityUsd}`;
  if (token.onBondingCurve && !c.allowBondingCurve) return 'Bonding curve wyłączona';
  const created = token.pairCreatedAt ?? token.firstSeen;
  if (Date.now() - created > c.maxTokenAgeMin * 60_000) return 'Token za stary';
  if (params.requireSmartMoney && c.smartMoneyBuys < 1) return 'Brak zakupu smart money';
  return null;
}

export interface ExitAction {
  fraction: number; // of REMAINING tokens
  reason: string;
  tpIndex?: number;
}

export interface ExitParams {
  stopLossPct: number;
  trailingStopPct: number;
  timeStopMin: number;
}

/**
 * Update dynamic stop and decide exits for a new price.
 * - Initial SL at entry*(1-SL%) (set at open, widened for volatile tokens).
 * - After first TP: stop moves to break-even.
 * - Trailing stop activates once gain ≥ max(30%, trailing%) and tightens after the second TP.
 * - Time stop: exit if after timeStopMin the position is < +10%.
 */
export function evaluateExit(p: Position, price: number, now: number, ex: ExitParams): { actions: ExitAction[]; stopLossPrice: number; trailingActive: boolean; peakPrice: number } {
  const peak = Math.max(p.peakPrice, price);
  let stop = p.stopLossPrice;
  let trailing = p.trailingActive;
  const gainPct = ((price - p.entryPrice) / p.entryPrice) * 100;
  const peakGainPct = ((peak - p.entryPrice) / p.entryPrice) * 100;
  const actions: ExitAction[] = [];

  // Take-profit ladder (fractions are of the ORIGINAL size; convert to fraction of remaining)
  let remainingFrac = p.tokenAmount / p.initialTokenAmount;
  p.takeProfits.forEach((tp, i) => {
    if (tp.done || gainPct < tp.pct || remainingFrac <= 0.0001) return;
    const sellOfOriginal = Math.min(tp.sellFraction, remainingFrac);
    actions.push({ fraction: sellOfOriginal / remainingFrac, reason: `Take profit ${i + 1} (+${tp.pct}%)`, tpIndex: i });
    remainingFrac -= sellOfOriginal;
  });
  const tpsDone = p.takeProfits.filter((t) => t.done).length + actions.length;

  if (tpsDone >= 1) stop = Math.max(stop, p.entryPrice * 1.02); // break-even incl. fees
  if (peakGainPct >= Math.max(30, ex.trailingStopPct)) trailing = true;
  if (trailing) {
    const trail = tpsDone >= 2 ? ex.trailingStopPct * 0.75 : ex.trailingStopPct;
    stop = Math.max(stop, peak * (1 - trail / 100));
  }

  if (remainingFrac > 0.0001 && price <= stop) {
    const why = trailing ? `Trailing stop (${((stop / peak - 1) * 100).toFixed(0)}% od szczytu)` : tpsDone >= 1 ? 'Stop na break-even' : `Stop loss (${gainPct.toFixed(1)}%)`;
    return { actions: [{ fraction: 1, reason: why }], stopLossPrice: stop, trailingActive: trailing, peakPrice: peak };
  }
  if (remainingFrac > 0.0001 && !actions.length && now - p.openedAt > ex.timeStopMin * 60_000 && gainPct < 10 && tpsDone === 0) {
    return { actions: [{ fraction: 1, reason: `Time stop (${ex.timeStopMin} min bez ruchu)` }], stopLossPrice: stop, trailingActive: trailing, peakPrice: peak };
  }
  return { actions, stopLossPrice: stop, trailingActive: trailing, peakPrice: peak };
}

/** Volatility-adjusted initial stop: widen up to 1.4x for tokens moving a lot in 5m. */
export function initialStop(entry: number, stopLossPct: number, priceChange5m?: number): number {
  const vol = Math.abs(priceChange5m ?? 0);
  const widen = Math.min(1.4, 1 + vol / 100);
  return entry * (1 - Math.min(60, stopLossPct * widen) / 100);
}
