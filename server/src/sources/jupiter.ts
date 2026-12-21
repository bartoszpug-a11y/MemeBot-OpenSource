import { config } from '../core/config.js';
import { getJson, registerSource } from '../core/http.js';

// Jupiter API: https://dev.jup.ag  — base api.jup.ag (keyless 0.5 RPS; free key via portal.jup.ag => 1 RPS).
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
const BASE = 'https://api.jup.ag';
registerSource('jupiter', config.jupiterApiKey ? 1100 : 2100);

let keyRejected = false;
const headers = () => (config.jupiterApiKey && !keyRejected ? { 'x-api-key': config.jupiterApiKey } : undefined);
/** Keyless access still works (0.5 RPS): drop a rejected key instead of stopping quotes. */
async function jget<T>(url: string, retries?: number): Promise<T> {
  try {
    return await getJson<T>('jupiter', url, { headers: headers(), retries });
  } catch (e) {
    if (headers() && /HTTP 401/.test((e as Error).message)) {
      keyRejected = true;
      return getJson<T>('jupiter', url, { retries });
    }
    throw e;
  }
}

export interface JupPrice {
  usdPrice: number;
  liquidity?: number;
  decimals: number;
  priceChange24h?: number;
  blockId?: number;
}

/** Price API v3, up to 50 mints per call. */
export async function prices(mints: string[]): Promise<Record<string, JupPrice>> {
  const out: Record<string, JupPrice> = {};
  for (let i = 0; i < mints.length; i += 50) {
    const ids = mints.slice(i, i + 50).join(',');
    const r = await jget<Record<string, JupPrice | null>>(`${BASE}/price/v3?ids=${ids}`);
    for (const [k, v] of Object.entries(r ?? {})) if (v && v.usdPrice) out[k] = v;
  }
  return out;
}

export interface JupQuote {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct: string;
  slippageBps: number;
  routePlan: { swapInfo: { label?: string; feeAmount?: string; feeMint?: string } ; percent: number }[];
}

export async function quote(inputMint: string, outputMint: string, amountRaw: bigint, slippageBps: number): Promise<JupQuote> {
  const url = `${BASE}/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}&slippageBps=${slippageBps}&swapMode=ExactIn`;
  return jget<JupQuote>(url, 2);
}

let solCache = { price: 0, at: 0 };
export async function solPrice(): Promise<number> {
  if (Date.now() - solCache.at < 30_000 && solCache.price) return solCache.price;
  const p = await prices([SOL_MINT]);
  const v = p[SOL_MINT]?.usdPrice;
  if (!v) throw new Error('SOL price unavailable');
  solCache = { price: v, at: Date.now() };
  return v;
}
export const cachedSolPrice = () => solCache.price;
