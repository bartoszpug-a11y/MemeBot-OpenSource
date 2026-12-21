import { config } from '../core/config.js';
import { getJson, registerSource } from '../core/http.js';

// RugCheck public API (no key needed for reports): https://api.rugcheck.xyz/swagger/index.html
const BASE = 'https://api.rugcheck.xyz/v1';
registerSource('rugcheck', config.rugcheckApiKey ? 600 : 1200);
// Optional key (JWT from rugcheck.xyz) is sent in the Authorization header.
let keyRejected = false;
export const rugcheckKeyRejected = () => keyRejected;
const auth = () => (config.rugcheckApiKey && !keyRejected ? { Authorization: config.rugcheckApiKey } : undefined);
/** Public endpoints work without a key: if the key is rejected, drop it instead of breaking security checks. */
async function withKeyFallback<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (auth() && /HTTP 401/.test((e as Error).message)) {
      keyRejected = true;
      return fn();
    }
    throw e;
  }
}

export interface RcReport {
  mint: string;
  creator?: string;
  creatorBalance?: number;
  token?: { supply?: number; decimals?: number; mintAuthority?: string | null; freezeAuthority?: string | null };
  mintAuthority?: string | null;
  freezeAuthority?: string | null;
  topHolders?: { address: string; owner?: string; pct: number; insider?: boolean; uiAmount?: number }[];
  risks?: { name: string; level: string; value?: string; description?: string; score?: number }[];
  score?: number;
  score_normalised?: number;
  markets?: { marketType?: string; lp?: { lpLockedPct?: number; quoteUSD?: number; baseUSD?: number } }[];
  totalMarketLiquidity?: number;
  totalHolders?: number;
  rugged?: boolean;
  knownAccounts?: Record<string, { name: string; type: string }>;
  graphInsidersDetected?: number;
  insiderNetworks?: { id: string; size: number; type: string; tokenAmount: number; activeAccounts?: number }[] | null;
  creatorTokens?: { mint: string; marketCap?: number; createdAt?: string }[] | null;
  launchpad?: { name?: string; platform?: string } | null;
  transferFee?: { pct?: number };
}

export const report = (mint: string) => withKeyFallback(() => getJson<RcReport>('rugcheck', `${BASE}/tokens/${mint}/report`, { timeoutMs: 20_000, headers: auth() }));

export interface RcNew {
  mint: string;
  symbol?: string;
  creator?: string;
  createAt?: string;
}
export const newTokens = () => withKeyFallback(() => getJson<RcNew[]>('rugcheck', `${BASE}/stats/new_tokens`, { headers: auth() }));

/** Auth-only endpoint: verifies the API key without side effects. */
export const verifyKey = () =>
  getJson<unknown>('rugcheck', `${BASE}/tokens/verified?limit=1`, { headers: config.rugcheckApiKey ? { Authorization: config.rugcheckApiKey } : undefined, retries: 0 });
