// Early-trade analysis of pump.fun launches from PumpPortal real-time data.
import type { EarlyStats } from '../core/types.js';
import { log } from '../core/log.js';
import { cachedSolPrice } from '../sources/jupiter.js';
import { pumpPortal, PUMPPORTAL_TRADES_ENABLED, type PpCreate, type PpTrade } from '../sources/pumpportal.js';
import * as rpc from '../sources/solanaRpc.js';
import { registry } from './registry.js';

const SUPPLY = 1e9; // pump.fun fixed supply
const WATCH_MS = 10 * 60_000;
const MAX_WATCHED = 200;
const KEEP_MS = 6 * 3600_000;

export interface EarlyBuyer {
  wallet: string;
  time: number;
  marketCapSol: number;
}

interface Internal {
  stats: EarlyStats;
  createdRecv: number;
  buyers: Set<string>;
  firstSecond: Map<string, number>; // wallet -> tokens bought in first 1s
  sniperWallets: Map<string, number>;
  earlyBuyers: EarlyBuyer[]; // first 60s
  watchedUntil: number;
}

const PUMP_START_MC_SOL = 28; // market cap of a fresh pump.fun curve, as observed in PumpPortal create events

class Early {
  private map = new Map<string, Internal>();
  private curves = new Map<string, string>(); // mint -> bonding curve account
  private rpcStats = new Map<string, { stats: EarlyStats | null; at: number; buyers: EarlyBuyer[] }>();
  private started = false;

  setBondingCurve(mint: string, curve: string) {
    if (this.curves.size > 20_000) this.curves.clear();
    this.curves.set(mint, curve);
  }

  start() {
    if (this.started) return;
    this.started = true;
    pumpPortal.on('create', (c: PpCreate) => this.onCreate(c));
    pumpPortal.on('trade', (t: PpTrade) => this.onTrade(t));
    pumpPortal.on('migrate', (m: { mint: string }) => {
      const e = this.map.get(m.mint);
      if (e) e.stats.migrated = true;
      if (registry.get('solana', m.mint)) registry.upsert('solana', m.mint, { onBondingCurve: false }, 'pump-migrated');
    });
    setInterval(() => this.housekeeping(), 30_000).unref();
  }

  private onCreate(c: PpCreate) {
    const now = Date.now();
    if (c.bondingCurveKey) this.setBondingCurve(c.mint, c.bondingCurveKey);
    const devPct = (c.initialBuy / SUPPLY) * 100;
    const stats: EarlyStats = {
      mint: c.mint,
      createdAt: now,
      creator: c.traderPublicKey,
      devInitialBuyPct: devPct,
      devSold: false,
      buys: c.initialBuy > 0 ? 1 : 0,
      sells: 0,
      uniqueBuyers: c.initialBuy > 0 ? 1 : 0,
      volumeSol: c.solAmount ?? 0,
      snipers: { count: 0, pctSupply: 0 },
      bundle: { wallets: c.initialBuy > 0 ? 1 : 0, pctSupply: c.initialBuy > 0 ? devPct : 0 },
      lastMarketCapSol: c.marketCapSol,
      migrated: false,
    };
    const it: Internal = {
      stats,
      createdRecv: now,
      buyers: new Set(c.initialBuy > 0 ? [c.traderPublicKey] : []),
      firstSecond: new Map(c.initialBuy > 0 ? [[c.traderPublicKey, c.initialBuy]] : []),
      sniperWallets: new Map(),
      earlyBuyers: [],
      watchedUntil: now + WATCH_MS,
    };
    this.map.set(c.mint, it);
    const sol = cachedSolPrice();
    registry.upsert(
      'solana',
      c.mint,
      { symbol: c.symbol, name: c.name, creator: c.traderPublicKey, onBondingCurve: true, marketCap: sol ? c.marketCapSol * sol : undefined, pairCreatedAt: now },
      'pumpportal',
    );
    if (pumpPortal.watchedTokenCount() < MAX_WATCHED) pumpPortal.watchTokens([c.mint]);
  }

  private onTrade(t: PpTrade) {
    const it = this.map.get(t.mint);
    if (!it) return;
    const now = Date.now();
    const s = it.stats;
    const dt = now - it.createdRecv;
    s.lastMarketCapSol = t.marketCapSol ?? s.lastMarketCapSol;
    s.volumeSol += t.solAmount ?? 0;
    if (t.txType === 'buy') {
      s.buys++;
      if (!it.buyers.has(t.traderPublicKey)) {
        it.buyers.add(t.traderPublicKey);
        s.uniqueBuyers = it.buyers.size;
      }
      if (dt <= 1000) {
        it.firstSecond.set(t.traderPublicKey, (it.firstSecond.get(t.traderPublicKey) ?? 0) + t.tokenAmount);
        s.bundle = { wallets: it.firstSecond.size, pctSupply: (sum(it.firstSecond) / SUPPLY) * 100 };
      }
      if (dt <= 3000 && t.traderPublicKey !== s.creator) {
        it.sniperWallets.set(t.traderPublicKey, (it.sniperWallets.get(t.traderPublicKey) ?? 0) + t.tokenAmount);
        s.snipers = { count: it.sniperWallets.size, pctSupply: (sum(it.sniperWallets) / SUPPLY) * 100 };
      }
      if (dt <= 60_000 && t.traderPublicKey !== s.creator) it.earlyBuyers.push({ wallet: t.traderPublicKey, time: now, marketCapSol: t.marketCapSol });
    } else {
      s.sells++;
      if (t.traderPublicKey === s.creator) s.devSold = true;
    }
    const sol = cachedSolPrice();
    const tok = registry.get('solana', t.mint);
    // Keep bonding-curve market cap fresh until DexScreener data arrives.
    if (sol && tok && tok.onBondingCurve && !tok.pairAddress) registry.upsert('solana', t.mint, { marketCap: t.marketCapSol * sol });
  }

  private housekeeping() {
    const now = Date.now();
    const unwatch: string[] = [];
    for (const [mint, it] of this.map) {
      if (it.watchedUntil && now > it.watchedUntil) {
        unwatch.push(mint);
        it.watchedUntil = 0;
      }
      if (now - it.createdRecv > KEEP_MS) this.map.delete(mint);
    }
    if (unwatch.length) pumpPortal.unwatchTokens(unwatch);
  }

  /** Live stats only when PumpPortal trade streams are enabled (they need a funded key); else RPC-derived launch stats. */
  get(mint: string): EarlyStats | null {
    const live = this.map.get(mint);
    if (live && PUMPPORTAL_TRADES_ENABLED) return live.stats;
    return this.rpcStats.get(mint)?.stats ?? null;
  }
  isLive(mint: string): boolean {
    return PUMPPORTAL_TRADES_ENABLED && this.map.has(mint);
  }

  /**
   * Free fallback: reconstruct the launch from Solana RPC. Reads the bonding curve's full signature history
   * (only when it has < 4000 txs), then parses the txs in the creation slot (+2 slots) to find
   * bundled buys (same slot as create) and snipers (first 3 slots). Amounts come from token balance deltas.
   */
  async analyzeLaunch(mint: string): Promise<EarlyStats | null> {
    if (this.isLive(mint)) return this.get(mint);
    const cached = this.rpcStats.get(mint);
    if (cached) return cached.stats;
    const curve = this.curves.get(mint);
    if (!curve) return null;
    this.rpcStats.set(mint, { stats: null, at: Date.now(), buyers: [] }); // mark attempted
    try {
      let all: rpc.SigInfo[] = [];
      let before: string | undefined;
      for (let page = 0; page < 4; page++) {
        const sigs = await rpc.getSignatures(curve, { limit: 1000, before });
        all = all.concat(sigs);
        if (sigs.length < 1000) {
          before = undefined;
          break;
        }
        before = sigs[sigs.length - 1].signature;
      }
      if (before) return null; // history too long to reach creation cheaply
      all.sort((a, b) => a.slot - b.slot);
      if (!all.length) return null;
      const createSlot = all[0].slot;
      const first = all.filter((s) => !s.err && s.slot <= createSlot + 2).slice(0, 12);
      let creator = '';
      let devBuy = 0;
      const bundle = new Map<string, number>();
      const snipers = new Map<string, number>();
      const buyers: EarlyBuyer[] = [];
      for (let i = 0; i < first.length; i++) {
        const tx = await rpc.getParsedTx(first[i].signature);
        if (!tx?.meta) continue;
        const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey ?? '';
        if (i === 0) creator = signer;
        for (const [owner, m] of rpc.tokenDeltas(tx, mint)) {
          const d = m.get(mint) ?? 0;
          if (d <= 0 || owner === curve) continue;
          if (owner === creator) devBuy += d;
          if (first[i].slot === createSlot) bundle.set(owner, (bundle.get(owner) ?? 0) + d);
          if (owner !== creator) {
            snipers.set(owner, (snipers.get(owner) ?? 0) + d);
            buyers.push({ wallet: owner, time: (first[i].blockTime ?? 0) * 1000, marketCapSol: PUMP_START_MC_SOL });
          }
        }
      }
      const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
      const stats: EarlyStats = {
        mint,
        createdAt: (all[0].blockTime ?? 0) * 1000,
        creator,
        devInitialBuyPct: (devBuy / SUPPLY) * 100,
        devSold: false, // not derivable cheaply from RPC; dev balance comes from RugCheck
        buys: first.length,
        sells: 0,
        uniqueBuyers: new Set([...bundle.keys(), ...snipers.keys()]).size,
        volumeSol: 0,
        snipers: { count: snipers.size, pctSupply: (total(snipers) / SUPPLY) * 100 },
        bundle: { wallets: bundle.size, pctSupply: (total(bundle) / SUPPLY) * 100 },
        lastMarketCapSol: 0,
        migrated: false,
      };
      this.rpcStats.set(mint, { stats, at: Date.now(), buyers });
      if (this.rpcStats.size > 5000) this.rpcStats.delete(this.rpcStats.keys().next().value!);
      return stats;
    } catch (e) {
      log.debug({ mint, err: (e as Error).message }, 'launch analysis failed');
      return null;
    }
  }
  all(): EarlyStats[] {
    return [...this.map.values()].map((i) => i.stats);
  }
  earlyBuyers(): { mint: string; buyers: EarlyBuyer[] }[] {
    const live = [...this.map.entries()].filter(([, i]) => i.earlyBuyers.length).map(([mint, i]) => ({ mint, buyers: i.earlyBuyers }));
    const fromRpc = [...this.rpcStats.entries()].filter(([, v]) => v.buyers.length).map(([mint, v]) => ({ mint, buyers: v.buyers }));
    return [...live, ...fromRpc];
  }
}

function sum(m: Map<string, number>) {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

export const early = new Early();
