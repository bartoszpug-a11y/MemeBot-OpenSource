import { bus } from '../core/bus.js';
import { getDb } from '../core/db.js';
import type { Chain, TokenRow } from '../core/types.js';
import { tokenKey } from '../core/util.js';

const MAX_TOKENS = 3000;

function emptyRow(chain: Chain, address: string): TokenRow {
  const t = Date.now();
  return { chain, address, symbol: '?', name: '', sources: [], firstSeen: t, securityScore: null, aiScore: null, status: 'new', smartMoneyBuys: 0, updatedAt: t };
}

export function trendingScore(t: TokenRow): number {
  const vol = Math.log10(1 + (t.volume1h ?? 0));
  const chg = Math.max(-50, Math.min(200, t.priceChange1h ?? 0)) / 25;
  const b = t.buys1h ?? t.buys5m ?? 0;
  const s = t.sells1h ?? t.sells5m ?? 0;
  const pressure = b + s > 0 ? (b / (b + s) - 0.5) * 4 : 0;
  const boosts = Math.log10(1 + (t.boosts ?? 0));
  return vol + chg + pressure + boosts + t.smartMoneyBuys * 0.5;
}

class Registry {
  private map = new Map<string, TokenRow>();
  private dirty = new Set<string>();
  private flushTimer: NodeJS.Timeout | null = null;

  load() {
    const rows = getDb().prepare('SELECT data FROM tokens ORDER BY updated_at DESC LIMIT ?').all(MAX_TOKENS) as { data: string }[];
    for (const r of rows) {
      try {
        const t = JSON.parse(r.data) as TokenRow;
        this.map.set(tokenKey(t.chain, t.address), t);
      } catch {
        /* skip corrupt row */
      }
    }
  }

  /** After a portfolio reset nothing is held any more: tokens marked "bought" go back to the watch list. */
  releaseBought(): number {
    let n = 0;
    for (const t of [...this.map.values()]) if (t.status === 'bought') { this.upsert(t.chain, t.address, { status: 'watch' }); n++; }
    return n;
  }

  get(chain: Chain, address: string): TokenRow | undefined {
    return this.map.get(tokenKey(chain, address));
  }

  byAddress(address: string): TokenRow | undefined {
    for (const c of ['solana', 'base', 'ethereum', 'bsc'] as Chain[]) {
      const t = this.map.get(tokenKey(c, address)) ?? this.map.get(tokenKey(c, address.toLowerCase()));
      if (t) return t;
    }
    return undefined;
  }

  upsert(chain: Chain, address: string, patch: Partial<TokenRow>, source?: string): TokenRow {
    const key = tokenKey(chain, address);
    let t = this.map.get(key);
    if (!t) {
      t = emptyRow(chain, address);
      this.map.set(key, t);
      if (this.map.size > MAX_TOKENS) this.evict();
    }
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || k === 'sources' || k === 'chain' || k === 'address') continue;
      (t as any)[k] = v;
    }
    if (patch.sources) for (const s of patch.sources) if (!t.sources.includes(s)) t.sources.push(s);
    if (source && !t.sources.includes(source)) t.sources.push(source);
    t.updatedAt = Date.now();
    this.dirty.add(key);
    this.scheduleFlush();
    bus.publish({ type: 'token', data: t });
    return t;
  }

  private evict() {
    const sorted = [...this.map.entries()].filter(([, t]) => t.status !== 'bought').sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const drop = this.map.size - Math.floor(MAX_TOKENS * 0.9);
    for (let i = 0; i < drop && i < sorted.length; i++) this.map.delete(sorted[i][0]);
  }

  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => this.flush(), 2000);
  }

  flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.dirty.size) return;
    const db = getDb();
    const stmt = db.prepare(
      'INSERT INTO tokens(key,chain,address,data,first_seen,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at',
    );
    const keys = [...this.dirty];
    this.dirty.clear();
    db.transaction(() => {
      for (const k of keys) {
        const t = this.map.get(k);
        if (t) stmt.run(k, t.chain, t.address, JSON.stringify(t), t.firstSeen, t.updatedAt);
      }
    })();
  }

  list(view: 'live' | 'trending' | 'watch', limit: number, chain?: Chain): TokenRow[] {
    let arr = [...this.map.values()];
    if (chain) arr = arr.filter((t) => t.chain === chain);
    if (view === 'live') arr.sort((a, b) => b.firstSeen - a.firstSeen);
    else if (view === 'trending') {
      const cutoff = Date.now() - 6 * 3600_000;
      arr = arr.filter((t) => t.priceUsd && t.updatedAt > cutoff && (t.volume1h ?? 0) > 0);
      arr.sort((a, b) => trendingScore(b) - trendingScore(a));
    } else {
      arr = arr.filter((t) => t.status === 'watch' || t.status === 'bought');
      arr.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return arr.slice(0, limit);
  }

  size() {
    return this.map.size;
  }
  all(): TokenRow[] {
    return [...this.map.values()];
  }
}

export const registry = new Registry();
