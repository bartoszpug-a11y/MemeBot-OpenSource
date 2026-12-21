// Paper broker: simulates fills with real quotes. NEVER signs or sends transactions.
import * as jup from '../sources/jupiter.js';
import type { Chain } from '../core/types.js';
import { getSettings } from './settings.js';

export interface FillInput {
  chain: Chain;
  address: string;
  marketPrice: number; // USD per token (reference, from price feed)
  liquidityUsd?: number;
  decimals?: number;
  buyTaxPct?: number;
  sellTaxPct?: number;
  onBondingCurve?: boolean;
}

export interface Fill {
  tokens: number; // tokens received (buy) or sold (sell)
  usdGross: number; // USD that went into the swap (buy) / came out of the swap (sell), before network fees
  feeUsd: number; // network + priority (+ ATA rent on buy) + DEX/tax deltas folded into price
  effPrice: number; // USD per token actually achieved
  slippagePct: number; // vs marketPrice (positive = worse)
  priceImpactPct: number;
  source: 'jupiter' | 'cpmm-model';
  note?: string;
}

const LAMPORTS = 1e9;
const BASE_FEE_SOL = 0.000005;
const ATA_RENT_SOL = 0.00203928; // token account rent, refunded when the account is closed after full exit
const LATENCY_HAIRCUT = 0.005; // 0.5% drift between quote and landing — memecoins move fast

const decimalsCache = new Map<string, number>();
async function solDecimals(mint: string, hint?: number): Promise<number> {
  if (hint !== undefined) return hint;
  const c = decimalsCache.get(mint);
  if (c !== undefined) return c;
  const p = await jup.prices([mint]);
  const d = p[mint]?.decimals ?? 6;
  decimalsCache.set(mint, d);
  return d;
}

function solNetworkFeeUsd(solUsd: number) {
  return (BASE_FEE_SOL + getSettings().priorityFeeSol) * solUsd;
}

/** Constant-product model used for EVM chains or when Jupiter can't quote. */
export function cpmmBuy(usdIn: number, liqUsd: number, price: number, feePct: number, taxPct: number) {
  const R = Math.max(liqUsd / 2, 1); // USD-side reserve
  const net = usdIn * (1 - feePct / 100) * (1 - taxPct / 100);
  const impact = net / (R + net);
  const tokens = (net / price) * (1 - impact);
  return { tokens, impactPct: impact * 100 };
}
export function cpmmSell(tokens: number, liqUsd: number, price: number, feePct: number, taxPct: number) {
  const R = Math.max(liqUsd / 2, 1);
  const grossUsd = tokens * price;
  const impact = grossUsd / (R + grossUsd);
  const usdOut = grossUsd * (1 - impact) * (1 - feePct / 100) * (1 - taxPct / 100);
  return { usdOut, impactPct: impact * 100 };
}

function evmFeePct(chain: Chain) {
  return chain === 'solana' ? 1.0 : 0.3;
}
function gasUsd(chain: Chain) {
  if (chain === 'solana') return 0;
  return getSettings().evmGasUsd[chain];
}

export async function simulateBuy(inp: FillInput, usd: number): Promise<Fill> {
  if (inp.chain === 'solana') {
    try {
      const solUsd = await jup.solPrice();
      const fee = solNetworkFeeUsd(solUsd) + ATA_RENT_SOL * solUsd;
      const swapUsd = usd - fee;
      const lamports = BigInt(Math.floor((swapUsd / solUsd) * LAMPORTS));
      const q = await jup.quote(jup.SOL_MINT, inp.address, lamports, getSettings().slippageBps);
      const dec = await solDecimals(inp.address, inp.decimals);
      const tokens = (Number(q.outAmount) / 10 ** dec) * (1 - LATENCY_HAIRCUT);
      if (!(tokens > 0)) throw new Error('empty quote');
      const effPrice = swapUsd / tokens;
      return {
        tokens,
        usdGross: swapUsd,
        feeUsd: fee,
        effPrice,
        // vs. the route's mid price: price impact + modelled latency drift (signal price may be stale)
        slippagePct: Number(q.priceImpactPct) * 100 + LATENCY_HAIRCUT * 100,
        priceImpactPct: Number(q.priceImpactPct) * 100,
        source: 'jupiter',
      };
    } catch (e) {
      if (!inp.liquidityUsd) throw e;
      // fall through to model, flagged in note
      const r = modelBuy(inp, usd);
      r.note = `Jupiter niedostępny (${(e as Error).message.slice(0, 60)}), użyto modelu CPMM`;
      return r;
    }
  }
  return modelBuy(inp, usd);
}

function modelBuy(inp: FillInput, usd: number): Fill {
  if (!inp.liquidityUsd || !inp.marketPrice) throw new Error('brak danych o płynności do symulacji');
  const fee = inp.chain === 'solana' ? solNetworkFeeUsd(jup.cachedSolPrice() || 150) + ATA_RENT_SOL * (jup.cachedSolPrice() || 150) : gasUsd(inp.chain);
  const swapUsd = usd - fee;
  const { tokens, impactPct } = cpmmBuy(swapUsd, inp.liquidityUsd, inp.marketPrice, evmFeePct(inp.chain), inp.buyTaxPct ?? 0);
  const t = tokens * (1 - LATENCY_HAIRCUT);
  const effPrice = swapUsd / t;
  return { tokens: t, usdGross: swapUsd, feeUsd: fee, effPrice, slippagePct: ((effPrice - inp.marketPrice) / inp.marketPrice) * 100, priceImpactPct: impactPct, source: 'cpmm-model' };
}

export async function simulateSell(inp: FillInput, tokens: number, closesPosition: boolean): Promise<Fill> {
  if (inp.chain === 'solana') {
    try {
      const solUsd = await jup.solPrice();
      const dec = await solDecimals(inp.address, inp.decimals);
      const raw = BigInt(Math.floor(tokens * 10 ** dec));
      const q = await jup.quote(inp.address, jup.SOL_MINT, raw, getSettings().slippageBps);
      const usdGross = (Number(q.outAmount) / LAMPORTS) * solUsd * (1 - LATENCY_HAIRCUT);
      const fee = solNetworkFeeUsd(solUsd) - (closesPosition ? ATA_RENT_SOL * solUsd : 0);
      const effPrice = usdGross / tokens;
      return {
        tokens,
        usdGross,
        feeUsd: fee,
        effPrice,
        slippagePct: Number(q.priceImpactPct) * 100 + LATENCY_HAIRCUT * 100,
        priceImpactPct: Number(q.priceImpactPct) * 100,
        source: 'jupiter',
      };
    } catch (e) {
      if (!inp.liquidityUsd) throw e;
      const r = modelSell(inp, tokens);
      r.note = `Jupiter niedostępny (${(e as Error).message.slice(0, 60)}), użyto modelu CPMM`;
      return r;
    }
  }
  return modelSell(inp, tokens);
}

function modelSell(inp: FillInput, tokens: number): Fill {
  if (!inp.liquidityUsd || !inp.marketPrice) throw new Error('brak danych o płynności do symulacji');
  const fee = inp.chain === 'solana' ? solNetworkFeeUsd(jup.cachedSolPrice() || 150) : gasUsd(inp.chain);
  const { usdOut, impactPct } = cpmmSell(tokens, inp.liquidityUsd, inp.marketPrice, evmFeePct(inp.chain), inp.sellTaxPct ?? 0);
  const usdGross = usdOut * (1 - LATENCY_HAIRCUT);
  const effPrice = usdGross / tokens;
  return { tokens, usdGross, feeUsd: fee, effPrice, slippagePct: ((inp.marketPrice - effPrice) / inp.marketPrice) * 100, priceImpactPct: impactPct, source: 'cpmm-model' };
}

/** Re-scale a primary fill for a shadow strategy of a different size (same effective price, fees fixed). */
export function scaleFill(f: Fill, usd: number): Fill {
  const swapUsd = Math.max(usd - f.feeUsd, 0);
  return { ...f, usdGross: swapUsd, tokens: swapUsd / f.effPrice };
}
