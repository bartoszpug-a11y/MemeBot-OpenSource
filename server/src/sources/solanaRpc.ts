import { rpcUrl, config, rejectRpcKey, PUBLIC_RPC } from '../core/config.js';
import { log } from '../core/log.js';
import { getJson, registerSource } from '../core/http.js';

// Public RPC is rate-limited; a free Helius key (HELIUS_API_KEY) is recommended.
// Helius Free: 10 RPC req/s and 1M credits/month (https://www.helius.dev/pricing). We stay at ~4 req/s and meter credits
// per day, so background analytics (smart money, launch analysis) can never use up the month.
registerSource('solana-rpc', config.heliusApiKey || config.solanaRpcUrl ? 250 : 700);

const DAILY_CREDITS = Number(process.env.HELIUS_DAILY_CREDITS ?? 30000); // ≈ 0.9M/month
const COST: Record<string, number> = { getSignaturesForAddress: 10 }; // signatures-only responses: 10 credits
const dayKey = () => new Date().toISOString().slice(0, 10);
let credits = { day: dayKey(), used: 0 };
export function rpcCreditsToday() {
  if (credits.day !== dayKey()) credits = { day: dayKey(), used: 0 };
  return { used: credits.used, budget: DAILY_CREDITS, metered: !!config.heliusApiKey && !config.solanaRpcUrl };
}

export class RpcBudgetError extends Error {}

let probe: { at: number; ok: boolean } | null = null;
async function keyWorks(): Promise<boolean> {
  if (probe && Date.now() - probe.at < 10 * 60_000) return probe.ok;
  let ok = false;
  for (let attempt = 0; attempt < 2 && !ok; attempt++) {
    if (attempt) await new Promise((res) => setTimeout(res, 3000));
    try {
      const r = await getJson<{ result?: unknown }>('solana-rpc', rpcUrl(), { body: { jsonrpc: '2.0', id: 1, method: 'getSlot' }, retries: 0, label: 'getSlot (test klucza)' });
      ok = r.result != null;
    } catch (e) {
      ok = !/HTTP 40[13]/.test((e as Error).message);
    }
  }
  probe = { at: Date.now(), ok };
  return ok;
}

/** priority 'low' = background analytics; skipped once the daily Helius credit budget is used. */
async function rpc<T>(method: string, params: unknown[], priority: 'high' | 'low' = 'high'): Promise<T> {
  const c = rpcCreditsToday();
  if (c.metered) {
    const cost = COST[method] ?? 1;
    if (priority === 'low' && c.used + cost > DAILY_CREDITS) throw new RpcBudgetError('dzienny budżet kredytów Helius wykorzystany');
    credits.used += cost;
  }
  const call = (url = rpcUrl()) => getJson<{ result?: T; error?: { message: string } }>('solana-rpc', url, { body: { jsonrpc: '2.0', id: 1, method, params }, label: method });
  let r: Awaited<ReturnType<typeof call>>;
  try {
    r = await call();
  } catch (e) {
    if (!/HTTP 40[13]/.test((e as Error).message) || rpcUrl() === PUBLIC_RPC) throw e;
    // 401/403 can be method-specific (plan restrictions). Only drop the key if a basic call with it fails too.
    if (!(await keyWorks())) {
      rejectRpcKey();
      log.warn('Solana RPC key refused twice (getSlot 401/403) – public RPC for 10 min, then the key is tried again');
      probe = null;
    } else log.warn({ method }, 'RPC method refused for this key/plan – this call goes to the public RPC, key kept');
    r = await call(PUBLIC_RPC);
  }
  if (r.error) throw new Error(`rpc ${method}: ${r.error.message}`);
  return r.result as T;
}

export interface MintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: number; // ui amount
  decimals: number;
  program: string;
}

export async function getMintInfo(mint: string): Promise<MintInfo | null> {
  const r = await rpc<{ value: any }>('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
  const info = r?.value?.data?.parsed?.info;
  if (!info) return null;
  return {
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    decimals: info.decimals,
    supply: Number(info.supply) / 10 ** info.decimals,
    program: r.value.owner,
  };
}

export async function getLargestAccounts(mint: string): Promise<{ address: string; uiAmount: number }[]> {
  const r = await rpc<{ value: { address: string; uiAmount: number }[] }>('getTokenLargestAccounts', [mint]);
  return r?.value ?? [];
}

export interface SigInfo {
  signature: string;
  slot: number;
  err: unknown;
  blockTime?: number | null;
}

export async function getSignatures(address: string, opts: { limit?: number; before?: string; until?: string; priority?: 'high' | 'low' } = {}): Promise<SigInfo[]> {
  return (await rpc<SigInfo[]>('getSignaturesForAddress', [address, { limit: opts.limit ?? 1000, before: opts.before, until: opts.until }], opts.priority ?? 'low')) ?? [];
}

export interface ParsedTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { uiAmount: number | null; amount: string; decimals: number };
}
export interface ParsedTx {
  slot: number;
  blockTime?: number | null;
  meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: ParsedTokenBalance[]; postTokenBalances?: ParsedTokenBalance[] } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } };
}

export async function getParsedTx(signature: string): Promise<ParsedTx | null> {
  return rpc<ParsedTx | null>('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], 'low');
}

/** Net token balance change per owner for a mint in one tx (ui units). */
export function tokenDeltas(tx: ParsedTx, mint?: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>(); // owner -> mint -> delta
  const add = (b: ParsedTokenBalance, sign: number) => {
    if (!b.owner || (mint && b.mint !== mint)) return;
    const m = out.get(b.owner) ?? new Map<string, number>();
    m.set(b.mint, (m.get(b.mint) ?? 0) + sign * (b.uiTokenAmount.uiAmount ?? 0));
    out.set(b.owner, m);
  };
  for (const b of tx.meta?.preTokenBalances ?? []) add(b, -1);
  for (const b of tx.meta?.postTokenBalances ?? []) add(b, 1);
  return out;
}
