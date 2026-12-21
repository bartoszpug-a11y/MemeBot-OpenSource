import { getJson, registerSource } from '../core/http.js';
import type { Chain } from '../core/types.js';

// GoPlus Security API (free, no key for low volume): https://docs.gopluslabs.io/reference/api-overview
const BASE = 'https://api.gopluslabs.io/api/v1';
registerSource('goplus', 2100);

export const EVM_CHAIN_ID: Record<Exclude<Chain, 'solana'>, number> = { ethereum: 1, bsc: 56, base: 8453 };

export type GpEvm = Record<string, any> & {
  is_honeypot?: string;
  buy_tax?: string;
  sell_tax?: string;
  is_mintable?: string;
  cannot_sell_all?: string;
  is_open_source?: string;
  is_proxy?: string;
  hidden_owner?: string;
  transfer_pausable?: string;
  is_blacklisted?: string;
  owner_address?: string;
  creator_address?: string;
  creator_percent?: string;
  holder_count?: string;
  holders?: { address: string; tag?: string; is_contract?: number; percent: string; is_locked?: number }[];
  lp_holders?: { address: string; percent: string; is_locked?: number }[];
};

export async function evmSecurity(chain: Exclude<Chain, 'solana'>, address: string): Promise<GpEvm | null> {
  const r = await getJson<{ code: number; result: Record<string, GpEvm> }>('goplus', `${BASE}/token_security/${EVM_CHAIN_ID[chain]}?contract_addresses=${address}`);
  return r.result?.[address.toLowerCase()] ?? Object.values(r.result ?? {})[0] ?? null;
}

export async function solanaSecurity(mint: string): Promise<Record<string, any> | null> {
  const r = await getJson<{ code: number; result: Record<string, any> }>('goplus', `${BASE}/solana/token_security?contract_addresses=${mint}`);
  return r.result?.[mint] ?? null;
}
