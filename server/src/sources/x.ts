import { config } from '../core/config.js';
import { kvGet, kvSet } from '../core/db.js';
import { getJson, registerSource } from '../core/http.js';
import type { TokenRow } from '../core/types.js';

// X API v2 is pay-per-use: ~$0.005 per post read (https://docs.x.com/x-api/getting-started/pricing).
// Safety: disabled unless X_ENABLED=1, hard monthly read budget (X_MONTHLY_READ_BUDGET), only for buy candidates,
// 10 posts per query, results cached 6 h per token. Also set a spending limit in the X developer console.
const ready = () => !!(config.xBearerToken && config.xEnabled);
registerSource(
  'x',
  1500,
  ready(),
  !config.xBearerToken ? 'brak X_BEARER_TOKEN' : !config.xEnabled ? 'wyłączone (X_ENABLED=0), API płatne za odczyt' : undefined,
);

const BASE = 'https://api.x.com/2';
const monthKey = () => `x:reads:${new Date().toISOString().slice(0, 7)}`;
export const xUsage = () => ({ used: kvGet<number>(monthKey(), 0), budget: config.xMonthlyReadBudget, enabled: ready() });

export interface XSocial {
  mentions: number; // posts found (max 10 per query, last 7 days)
  uniqueAuthors: number;
  engagement: number; // likes + reposts + replies + quotes
  newestAt?: number;
  checkedAt: number;
}

const cache = new Map<string, XSocial>();

export function buildQuery(address: string, symbol: string): string {
  const sym = symbol.replace(/[^A-Za-z0-9_]/g, '');
  const parts = [address];
  if (sym.length >= 3) parts.push('"$' + sym + '"');
  return '(' + parts.join(' OR ') + ') -is:retweet';
}

export async function socialFor(t: TokenRow): Promise<XSocial | null> {
  if (!ready()) return null;
  const hit = cache.get(t.address);
  if (hit && Date.now() - hit.checkedAt < 6 * 3600_000) return hit;
  const used = kvGet<number>(monthKey(), 0);
  if (used + 10 > config.xMonthlyReadBudget) return null;
  kvSet(monthKey(), used + 10); // reserve before the call so failures can't overspend
  const q = encodeURIComponent(buildQuery(t.address, t.symbol ?? ''));
  const r = await getJson<{ data?: { author_id: string; created_at?: string; public_metrics?: Record<string, number> }[] }>(
    'x',
    `${BASE}/tweets/search/recent?query=${q}&max_results=10&tweet.fields=public_metrics,created_at,author_id`,
    { headers: { Authorization: `Bearer ${config.xBearerToken}` }, retries: 0 },
  );
  const posts = r.data ?? [];
  const pm = (p: (typeof posts)[number], k: string) => p.public_metrics?.[k] ?? 0;
  const s: XSocial = {
    mentions: posts.length,
    uniqueAuthors: new Set(posts.map((p) => p.author_id)).size,
    engagement: posts.reduce((a, p) => a + pm(p, 'like_count') + pm(p, 'retweet_count') + pm(p, 'reply_count') + pm(p, 'quote_count'), 0),
    newestAt: posts[0]?.created_at ? Date.parse(posts[0].created_at) : undefined,
    checkedAt: Date.now(),
  };
  cache.set(t.address, s);
  return s;
}

/** Key check via the usage endpoint (reports project usage; reads no posts). */
export async function verifyKey(): Promise<unknown> {
  if (!config.xBearerToken) throw new Error('brak X_BEARER_TOKEN');
  return getJson('x', `${BASE}/usage/tweets`, { headers: { Authorization: `Bearer ${config.xBearerToken}` }, retries: 0 });
}
