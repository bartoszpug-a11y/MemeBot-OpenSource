import { getJson, registerSource } from '../core/http.js';
import type { Chain, TokenRow } from '../core/types.js';
import { n } from '../core/util.js';

// Docs: https://docs.dexscreener.com/api/reference  (60 rpm for profile/boost endpoints, 300 rpm for pairs)
const BASE = 'https://api.dexscreener.com';
registerSource('dexscreener', 400); // ~150 rpm base; slows down automatically on 429 (Render egress IPs are shared)

export const DS_CHAIN: Record<string, Chain | undefined> = { solana: 'solana', base: 'base', ethereum: 'ethereum', bsc: 'bsc' };

export interface DsListing {
  chainId: string;
  tokenAddress: string;
  description?: string;
  icon?: string;
  links?: { type?: string; label?: string; url: string }[];
  totalAmount?: number;
  amount?: number;
}

export const latestProfiles = () => getJson<DsListing[]>('dexscreener', `${BASE}/token-profiles/latest/v1`);
export const latestBoosts = () => getJson<DsListing[]>('dexscreener', `${BASE}/token-boosts/latest/v1`);
export const topBoosts = () => getJson<DsListing[]>('dexscreener', `${BASE}/token-boosts/top/v1`);

export interface DsPair {
  chainId: string;
  dexId: string;
  url: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceNative?: string;
  priceUsd?: string;
  txns?: Record<'m5' | 'h1' | 'h6' | 'h24', { buys: number; sells: number }>;
  volume?: Partial<Record<'m5' | 'h1' | 'h6' | 'h24', number>>;
  priceChange?: Partial<Record<'m5' | 'h1' | 'h6' | 'h24', number>>;
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: { imageUrl?: string; websites?: { url: string }[]; socials?: { type: string; url: string }[] };
  boosts?: { active?: number };
}

/** Up to 30 addresses per call. Returns the most liquid pair per base token. */
export async function pairsForTokens(chain: Chain, addresses: string[]): Promise<Map<string, DsPair>> {
  const out = new Map<string, DsPair>();
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30);
    const pairs = await getJson<DsPair[]>('dexscreener', `${BASE}/tokens/v1/${chain}/${chunk.join(',')}`);
    for (const p of pairs ?? []) {
      const addr = p.baseToken.address;
      const key = chain === 'solana' ? addr : addr.toLowerCase();
      const prev = out.get(key);
      if (!prev || (p.liquidity?.usd ?? 0) > (prev.liquidity?.usd ?? 0)) out.set(key, p);
    }
  }
  return out;
}

/** Map a DexScreener pair into TokenRow market fields. */
export function pairToFields(p: DsPair): Partial<TokenRow> {
  const socials = p.info?.socials ?? [];
  return {
    symbol: p.baseToken.symbol,
    name: p.baseToken.name,
    imageUrl: p.info?.imageUrl,
    pairAddress: p.pairAddress,
    dexId: p.dexId,
    pairCreatedAt: p.pairCreatedAt,
    priceUsd: n(p.priceUsd),
    marketCap: n(p.marketCap) ?? n(p.fdv),
    liquidityUsd: n(p.liquidity?.usd),
    volume5m: n(p.volume?.m5),
    volume1h: n(p.volume?.h1),
    volume24h: n(p.volume?.h24),
    priceChange5m: n(p.priceChange?.m5),
    priceChange1h: n(p.priceChange?.h1),
    priceChange24h: n(p.priceChange?.h24),
    buys5m: p.txns?.m5?.buys,
    sells5m: p.txns?.m5?.sells,
    buys1h: p.txns?.h1?.buys,
    sells1h: p.txns?.h1?.sells,
    boosts: p.boosts?.active,
    pairUrl: p.url,
    twitter: socials.find((s) => s.type === 'twitter')?.url,
    telegram: socials.find((s) => s.type === 'telegram')?.url,
    website: p.info?.websites?.[0]?.url,
    onBondingCurve: p.dexId === 'pumpfun' ? true : undefined,
  };
}
