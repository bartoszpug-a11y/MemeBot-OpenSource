import { config } from '../core/config.js';
import { kvGet, kvSet } from '../core/db.js';
import { getJson, registerSource } from '../core/http.js';

// Birdeye: free "Standard" plan = 30,000 compute units (CU) per month (https://data.birdeye.so/docs/resources/faqs).
// We meter our own usage and stop before the monthly budget is used up. Disabled without BIRDEYE_API_KEY.
registerSource('birdeye', 1100, !!config.birdeyeApiKey, config.birdeyeApiKey ? undefined : 'brak BIRDEYE_API_KEY');

const BASE = 'https://public-api.birdeye.so';
const CU = { trending: 50, price: 10 }; // conservative per-call estimates
const monthKey = () => `birdeye:cu:${new Date().toISOString().slice(0, 7)}`;

export function birdeyeUsage() {
  return { used: kvGet<number>(monthKey(), 0), budget: config.birdeyeMonthlyCu };
}
function spend(cu: number): boolean {
  const used = kvGet<number>(monthKey(), 0);
  if (used + cu > config.birdeyeMonthlyCu * 0.95) return false; // keep 5% headroom
  kvSet(monthKey(), used + cu);
  return true;
}
const headers = (chain: string) => ({ 'X-API-KEY': config.birdeyeApiKey, 'x-chain': chain });

export interface BeTrending {
  address: string;
  symbol: string;
  name: string;
  logoURI?: string;
  liquidity?: number;
  volume24hUSD?: number;
  price?: number;
  rank?: number;
}

let lastTrendingAt = 0;
let lastTrending: BeTrending[] = [];

/** Trending tokens; called at most every BIRDEYE_TRENDING_EVERY_MIN minutes to stay inside the free plan. */
export async function trending(chain = 'solana', limit = 20): Promise<BeTrending[]> {
  if (!config.birdeyeApiKey) return [];
  if (Date.now() - lastTrendingAt < config.birdeyeTrendingEveryMin * 60_000) return lastTrending;
  lastTrendingAt = Date.now();
  if (!spend(CU.trending)) return lastTrending;
  const r = await getJson<{ success: boolean; data?: any }>(
    'birdeye',
    `${BASE}/defi/token_trending?sort_by=rank&sort_type=asc&offset=0&limit=${limit}`,
    { headers: headers(chain), retries: 0 },
  );
  const items: any[] = r.data?.tokens ?? r.data?.items ?? (Array.isArray(r.data) ? r.data : []);
  lastTrending = items
    .filter((x) => x?.address)
    .map((x) => ({ address: x.address, symbol: x.symbol, name: x.name, logoURI: x.logoURI ?? x.logo_uri, liquidity: x.liquidity, volume24hUSD: x.volume24hUSD ?? x.volume24hUsd, price: x.price, rank: x.rank }));
  return lastTrending;
}

/** Cheap key check (≈10 CU): SOL price. */
export async function verifyKey(): Promise<number> {
  if (!spend(CU.price)) throw new Error('miesięczny budżet CU wyczerpany');
  const r = await getJson<{ success: boolean; data?: { value?: number } }>('birdeye', `${BASE}/defi/price?address=So11111111111111111111111111111111111111112`, {
    headers: headers('solana'),
    retries: 0,
  });
  if (!r.success || !r.data?.value) throw new Error('nieoczekiwana odpowiedź Birdeye');
  return r.data.value;
}
