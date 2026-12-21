import { Agent, EnvHttpProxyAgent, fetch, type Dispatcher } from 'undici';
import { config } from './config.js';
import type { SourceStatus } from './types.js';
import { log } from './log.js';
import { kvGet, kvSet } from './db.js';
import { redact } from './redact.js';
import { sleep } from './util.js';

const lastRlLog = new Map<string, number>();

// Route through HTTPS_PROXY when present (cloud sandboxes); direct otherwise (VPS).
export const dispatcher: Dispatcher =
  process.env.HTTPS_PROXY || process.env.https_proxy ? new EnvHttpProxyAgent() : new Agent({ connections: 32 });

/**
 * Per-source rate limiter with adaptive backoff: min interval between requests, multiplied
 * (up to 16x) after HTTP 429 and relaxed again on successes. Retry-After is honoured.
 */
class Limiter {
  private next = 0;
  factor = 1;
  constructor(private minIntervalMs: number) {}
  async wait() {
    const t = Date.now();
    const at = Math.max(t, this.next);
    this.next = at + Math.max(this.minIntervalMs, 50) * this.factor;
    if (at > t) await sleep(at - t);
  }
  onRateLimited(retryAfterSec?: number) {
    this.factor = Math.min(16, this.factor * 2);
    if (retryAfterSec && retryAfterSec > 0) this.next = Math.max(this.next, Date.now() + Math.min(retryAfterSec, 120) * 1000);
  }
  onSuccess() {
    if (this.factor > 1) this.factor = Math.max(1, this.factor * 0.95);
  }
}

const statuses = new Map<string, SourceStatus>();
const limiters = new Map<string, Limiter>();

export function registerSource(name: string, minIntervalMs: number, enabled = true, note?: string) {
  limiters.set(name, new Limiter(minIntervalMs));
  statuses.set(name, { name, ok: enabled, calls: 0, errors: 0, enabled, note });
}
export function setSourceEnabled(name: string, enabled: boolean, note?: string) {
  const s = statuses.get(name);
  if (s) Object.assign(s, { enabled, note });
}
export function sourceStatuses(): SourceStatus[] {
  return [...statuses.values()];
}
export function markSource(name: string, ok: boolean, err?: string) {
  const s = statuses.get(name);
  if (!s) return;
  s.calls++;
  if (ok) {
    s.ok = true;
    s.lastOk = Date.now();
  } else {
    s.ok = false;
    s.errors++;
    s.lastError = err ? redact(err).slice(0, 200) : undefined;
    s.lastErrorAt = Date.now();
  }
}

// ---------- persistent request counters (per source, per UTC day; kept 40 days) ----------
type Daily = Record<string, Record<string, number>>; // day -> source -> requests
let daily: Daily | null = null;
let dirty = false;
const today = () => new Date().toISOString().slice(0, 10);
function loadDaily(): Daily {
  if (!daily) {
    try {
      daily = kvGet<Daily>('usage:daily', {});
    } catch {
      daily = {};
    }
  }
  return daily;
}
export function countRequest(source: string, n = 1) {
  const d = loadDaily();
  const k = today();
  (d[k] ??= {})[source] = (d[k][source] ?? 0) + n;
  dirty = true;
}
export function flushUsage() {
  if (!dirty || !daily) return;
  const keep = Object.keys(daily).sort().slice(-40);
  daily = Object.fromEntries(keep.map((k) => [k, daily![k]]));
  try {
    kvSet('usage:daily', daily);
    dirty = false;
  } catch {
    /* db not open yet */
  }
}
setInterval(flushUsage, 60_000).unref();
/** Requests made to a source: today, last 7 days and this calendar month (UTC). */
export function usageFor(source: string) {
  const d = loadDaily();
  const t = today();
  const month = t.slice(0, 7);
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  let week = 0;
  let mon = 0;
  for (const [day, m] of Object.entries(d)) {
    const v = m[source] ?? 0;
    if (day >= weekAgo) week += v;
    if (day.startsWith(month)) mon += v;
  }
  return { today: d[t]?.[source] ?? 0, last7d: week, month: mon };
}
export function resetUsageCacheForTests() {
  daily = null;
}

export class HttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export async function getJson<T = any>(
  source: string,
  url: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number; retries?: number; label?: string } = {},
): Promise<T> {
  if (config.disableNetwork) throw new Error('network disabled');
  const lim = limiters.get(source);
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await lim?.wait();
    countRequest(source);
    try {
      const res = await fetch(url, {
        method: opts.method ?? (opts.body ? 'POST' : 'GET'),
        headers: { accept: 'application/json', ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        dispatcher,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after'));
        lim?.onRateLimited(Number.isFinite(ra) ? ra : undefined);
        const st = statuses.get(source);
        if (st) {
          st.rateLimited = (st.rateLimited ?? 0) + 1;
          st.lastRateLimitedAt = Date.now();
        }
        if (Date.now() - (lastRlLog.get(source) ?? 0) > 60_000) {
          lastRlLog.set(source, Date.now());
          log.warn({ source, total429: st?.rateLimited, slowdown: Number(lim?.factor.toFixed(1) ?? 1), retryAfter: Number.isFinite(ra) ? ra : undefined }, 'rate limited (HTTP 429) – zwalniam zapytania');
        }
        lastErr = new HttpError(429, `${source}: rate limited (spowolnienie x${lim?.factor.toFixed(1) ?? 1})`);
        await res.body?.cancel().catch(() => {});
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new HttpError(res.status, `${source}${opts.label ? ` ${opts.label}` : ''}: HTTP ${res.status} ${txt.slice(0, 120)}`);
      }
      const data = (await res.json()) as T;
      lim?.onSuccess();
      markSource(source, true);
      return data;
    } catch (e) {
      lastErr = e;
      if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) break;
      if (attempt < retries) await sleep(800 * (attempt + 1));
    }
  }
  markSource(source, false, String((lastErr as Error)?.message ?? lastErr));
  throw lastErr;
}

export function limiterFactor(source: string): number {
  return limiters.get(source)?.factor ?? 1;
}
