// Smart-money tracker: user-added wallets + wallets auto-discovered from real early-buyer performance.
import { bus } from '../core/bus.js';
import { getDb, kvGet, kvSet } from '../core/db.js';
import { log } from '../core/log.js';
import type { SmartActivity, TrackedWallet } from '../core/types.js';
import { notify } from '../infra/notify.js';
import { cachedSolPrice } from '../sources/jupiter.js';
import { pumpPortal, PUMPPORTAL_TRADES_ENABLED, type PpTrade } from '../sources/pumpportal.js';
import * as rpc from '../sources/solanaRpc.js';
import { config } from '../core/config.js';
import { early } from './early.js';
import { registry } from './registry.js';

const MAX_AUTO = 50;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const IGNORE_MINTS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

class SmartMoney {
  private wallets = new Map<string, TrackedWallet>();
  private recent: SmartActivity[] = [];
  private started = false;
  private lastSig: Record<string, string> = {};
  private rr = 0;
  private lastPollOkAt = 0;

  start() {
    if (this.started) return;
    this.started = true;
    const rows = getDb().prepare('SELECT data FROM wallets').all() as { data: string }[];
    for (const r of rows) {
      const w = JSON.parse(r.data) as TrackedWallet;
      this.wallets.set(w.address, w);
    }
    const act = getDb().prepare('SELECT data FROM smart_activity ORDER BY id DESC LIMIT 500').all() as { data: string }[];
    this.recent = act.map((a) => JSON.parse(a.data) as SmartActivity).reverse();
    if (this.wallets.size) pumpPortal.watchAccounts([...this.wallets.keys()]);
    pumpPortal.on('trade', (t: PpTrade) => {
      const w = this.wallets.get(t.traderPublicKey);
      if (w) this.record(w, t.mint, t.txType, t.solAmount);
    });
    if (!PUMPPORTAL_TRADES_ENABLED) {
      // Free fallback: poll tracked wallets over Solana RPC (covers all DEXes, not only pump.fun).
      this.lastSig = kvGet('smart:lastSig', {});
      const tick = async () => {
        try {
          await this.pollWallets();
        } catch (e) {
          log.warn({ err: (e as Error).message }, 'smart-money poll failed');
        }
        setTimeout(tick, 120_000).unref();
      };
      setTimeout(tick, 5_000).unref();
    }
    setInterval(() => {
      try {
        this.discover();
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'smart-money discovery failed');
      }
    }, 5 * 60_000).unref();
  }

  private save(w: TrackedWallet) {
    getDb().prepare('INSERT INTO wallets(address,data) VALUES(?,?) ON CONFLICT(address) DO UPDATE SET data=excluded.data').run(w.address, JSON.stringify(w));
  }

  /** Poll up to N wallets per minute (round-robin); parse new swaps from token balance deltas. */
  private async pollWallets() {
    const list = [...this.wallets.values()];
    if (!list.length) return;
    const perCycle = config.heliusApiKey || config.solanaRpcUrl ? 15 : 8; // keeps Helius Free credits and public RPC limits safe
    for (let i = 0; i < Math.min(perCycle, list.length); i++) {
      const w = list[(this.rr + i) % list.length];
      const sigs = await rpc.getSignatures(w.address, { limit: 15, until: this.lastSig[w.address] });
      if (!sigs.length) continue;
      const first = !this.lastSig[w.address];
      this.lastSig[w.address] = sigs[0].signature;
      if (first) continue; // don't backfill history on first sight
      for (const s of sigs.filter((x) => !x.err).slice(0, 5).reverse()) {
        const tx = await rpc.getParsedTx(s.signature);
        if (!tx?.meta) continue;
        const idx = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === w.address);
        const solDelta = idx >= 0 ? (tx.meta.postBalances[idx] - tx.meta.preBalances[idx]) / 1e9 : 0;
        const mine = rpc.tokenDeltas(tx).get(w.address);
        if (!mine) continue;
        for (const [mint, d] of mine) {
          if (IGNORE_MINTS.has(mint) || Math.abs(d) < 1e-9) continue;
          this.record(w, mint, d > 0 ? 'buy' : 'sell', Math.abs(solDelta), (s.blockTime ?? 0) * 1000 || Date.now());
        }
      }
    }
    this.rr = (this.rr + perCycle) % Math.max(1, list.length);
    kvSet('smart:lastSig', this.lastSig);
    this.lastPollOkAt = Date.now();
  }

  private record(w: TrackedWallet, mint: string, side: 'buy' | 'sell', solAmount: number, time = Date.now()) {
    const sol = cachedSolPrice();
    const tok = registry.get('solana', mint);
    const t = { mint, txType: side };
    const a: SmartActivity = {
      time,
      wallet: w.address,
      label: w.label,
      mint,
      symbol: tok?.symbol,
      side,
      solAmount,
      usd: sol ? solAmount * sol : undefined,
    };
    this.recent.push(a);
    if (this.recent.length > 1000) this.recent.splice(0, this.recent.length - 1000);
    getDb().prepare('INSERT INTO smart_activity(time,data) VALUES(?,?)').run(a.time, JSON.stringify(a));
    w.trades++;
    w.lastActive = a.time;
    this.save(w);
    bus.publish({ type: 'smart', data: a });
    if (t.txType === 'buy') {
      registry.upsert('solana', t.mint, { smartMoneyBuys: this.buysFor(t.mint) }, 'smart-money');
    }
  }

  listWallets(): TrackedWallet[] {
    return [...this.wallets.values()].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
  }

  addWallet(address: string, label?: string, source: 'manual' | 'auto' = 'manual', note?: string): TrackedWallet {
    address = address.trim();
    if (!BASE58.test(address)) throw new Error('Nieprawidłowy adres Solana');
    const existing = this.wallets.get(address);
    if (existing) return existing;
    const w: TrackedWallet = { address, label: label?.trim() || `${address.slice(0, 4)}…${address.slice(-4)}`, source, addedAt: Date.now(), trades: 0, note };
    this.wallets.set(address, w);
    this.save(w);
    pumpPortal.watchAccounts([address]);
    return w;
  }

  removeWallet(address: string) {
    this.wallets.delete(address);
    getDb().prepare('DELETE FROM wallets WHERE address=?').run(address);
    pumpPortal.unwatchAccounts([address]);
  }

  activity(limit = 100): SmartActivity[] {
    return this.recent.slice(-limit).reverse();
  }

  /** Distinct tracked wallets that bought this mint within the window. */
  buysFor(mint: string, withinMs = 30 * 60_000): number {
    return this.countSide(mint, 'buy', withinMs);
  }
  /** Distinct tracked wallets that sold this mint within the window. */
  sellsFor(mint: string, withinMs = 30 * 60_000): number {
    return this.countSide(mint, 'sell', withinMs);
  }
  private countSide(mint: string, side: 'buy' | 'sell', withinMs: number): number {
    const since = Date.now() - withinMs;
    const set = new Set<string>();
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const a = this.recent[i];
      if (a.time < since) break;
      if (a.mint === mint && a.side === side) set.add(a.wallet);
    }
    return set.size;
  }
  /** Real monitoring state for BOT 1: tracked wallets and whether their feed worked in the last 10 min. */
  monitorState() {
    return { tracked: this.wallets.size, monitoring: this.wallets.size > 0 && (PUMPPORTAL_TRADES_ENABLED || Date.now() - this.lastPollOkAt < 10 * 60_000) };
  }

  /** Wallets that bought early (first 60s) into ≥2 different tokens that later reached ≥3x the market cap at their entry. */
  discover() {
    const sol = cachedSolPrice();
    if (!sol) return;
    const wins: Record<string, string[]> = kvGet('smart:wins', {});
    for (const { mint, buyers } of early.earlyBuyers()) {
      const tok = registry.get('solana', mint);
      if (!tok?.marketCap) continue;
      for (const b of buyers) {
        if (!b.marketCapSol) continue;
        const entryMcUsd = b.marketCapSol * sol;
        if (tok.marketCap >= entryMcUsd * 3) {
          const list = (wins[b.wallet] ??= []);
          if (!list.includes(mint)) list.push(mint);
        }
      }
    }
    // keep kv small
    const entries = Object.entries(wins).sort((a, b) => b[1].length - a[1].length).slice(0, 2000);
    kvSet('smart:wins', Object.fromEntries(entries));
    let autoCount = [...this.wallets.values()].filter((w) => w.source === 'auto').length;
    for (const [wallet, mints] of entries) {
      if (mints.length < 2 || this.wallets.has(wallet) || autoCount >= MAX_AUTO) continue;
      autoCount++;
      const w = this.addWallet(wallet, `auto #${autoCount}`, 'auto', `Wczesne wejście w ${mints.length} tokeny, które zrobiły ≥3x`);
      notify('info', 'Nowy portfel smart money', `${w.label}: ${wallet} (${w.note})`);
    }
  }
}

export const smartMoney = new SmartMoney();
