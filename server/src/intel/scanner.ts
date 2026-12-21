// 24/7 market scanner: discovery → enrichment → security → analysis → trading engine, plus position price monitor.
import { config } from '../core/config.js';
import { getDb, pruneOld } from '../core/db.js';
import { log } from '../core/log.js';
import type { Chain, TokenDetail, TokenRow } from '../core/types.js';
import { tokenKey } from '../core/util.js';
import { getSecurity } from '../security/engine.js';
import * as birdeye from '../sources/birdeye.js';
import * as ds from '../sources/dexscreener.js';
import * as jup from '../sources/jupiter.js';
import * as pumpfun from '../sources/pumpfun.js';
import * as rugcheck from '../sources/rugcheck.js';
import { engine } from '../trading/engine.js';
import { entryBlockReason } from '../trading/rules.js';
import { getSettings, strategyParams } from '../trading/settings.js';
import { analyze } from './analyzer.js';
import { early } from './early.js';
import { registry } from './registry.js';
import { smartMoney } from './smartMoney.js';

const PUMP_SUPPLY = 1e9;
const ENRICH_PER_CHAIN = 90; // 3 DexScreener calls per chain per cycle
const PIPELINE_BATCH = 8;
const REANALYZE_MS = 3 * 60_000;
const ENRICH_EVERY_MS = 60_000;

function enabledChains(): Chain[] {
  const c = getSettings().chains;
  return (Object.keys(c) as Chain[]).filter((k) => c[k]);
}

class Scanner {
  lastScanAt?: number;
  scansCompleted = 0;
  private timers: NodeJS.Timeout[] = [];
  private stopped = true;
  private lastEnriched = new Map<string, number>();
  private lastAnalyzed = new Map<string, number>();
  private pipelineBusy = false;

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.loop('sol-price', 30_000, async () => void (await jup.solPrice()));
    this.loop('discovery', config.scanIntervalSec * 1000, () => this.discover());
    this.loop('enrich', 10_000, () => this.enrich());
    this.loop('pipeline', 5_000, () => this.pipeline());
    this.loop('monitor', config.priceIntervalSec * 1000, () => this.monitor());
    this.loop('equity', 60_000, async () => engine.recordEquity());
    this.loop('prune', 6 * 3600_000, async () => pruneOld(), 60_000);
  }

  stop() {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  /** Non-overlapping loop that never dies on errors. */
  private loop(name: string, everyMs: number, fn: () => Promise<void>, firstDelay = 500) {
    const run = async () => {
      if (this.stopped) return;
      const t0 = Date.now();
      try {
        await fn();
      } catch (e) {
        log.warn({ loop: name, err: (e as Error).message }, 'scanner loop error');
      }
      if (!this.stopped) this.timers.push(setTimeout(run, Math.max(250, everyMs - (Date.now() - t0))));
    };
    this.timers.push(setTimeout(run, firstDelay));
  }

  // ------------------------------------------------------------ discovery
  async discover() {
    if (!engine.running && engine.killSwitch) return; // after emergency stop, idle
    const chains = new Set(enabledChains());
    const listings = await Promise.allSettled([ds.latestProfiles(), ds.latestBoosts(), ds.topBoosts()]);
    const tags = ['dexscreener-profile', 'dexscreener-boost', 'dexscreener-top'];
    listings.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      for (const l of r.value ?? []) {
        const chain = ds.DS_CHAIN[l.chainId];
        if (!chain || !chains.has(chain)) continue;
        const tw = l.links?.find((x) => x.type === 'twitter')?.url;
        const tg = l.links?.find((x) => x.type === 'telegram')?.url;
        const web = l.links?.find((x) => !x.type)?.url;
        registry.upsert(chain, l.tokenAddress, { description: l.description, twitter: tw, telegram: tg, website: web }, tags[i]);
      }
    });

    if (chains.has('solana')) {
      const [live, fresh, be] = await Promise.allSettled([pumpfun.currentlyLive(50), rugcheck.newTokens(), birdeye.trending('solana', 20)]);
      if (live.status === 'fulfilled') {
        for (const c of live.value ?? []) {
          if (c.bonding_curve) early.setBondingCurve(c.mint, c.bonding_curve);
          registry.upsert(
            'solana',
            c.mint,
            {
              symbol: c.symbol,
              name: c.name,
              description: c.description,
              imageUrl: c.image_uri,
              creator: c.creator,
              onBondingCurve: !c.complete,
              marketCap: c.usd_market_cap ?? c.market_cap_usd,
              twitter: c.twitter ?? undefined,
              telegram: c.telegram ?? undefined,
              website: c.website ?? undefined,
              pairCreatedAt: c.created_timestamp,
            },
            'pumpfun-live',
          );
        }
      }
      if (fresh.status === 'fulfilled') for (const n of fresh.value ?? []) registry.upsert('solana', n.mint, { symbol: n.symbol, creator: n.creator }, 'rugcheck-new');
      if (be.status === 'fulfilled') for (const b of be.value) registry.upsert('solana', b.address, { symbol: b.symbol, name: b.name, imageUrl: b.logoURI }, 'birdeye-trending');
    }
    this.lastScanAt = Date.now();
    this.scansCompleted++;
  }

  // ------------------------------------------------------------ enrichment
  async enrich() {
    const now = Date.now();
    for (const chain of enabledChains()) {
      const cands = registry
        .all()
        .filter((t) => t.chain === chain && now - t.updatedAt < 2 * 3600_000 && now - t.firstSeen > 45_000 && now - (this.lastEnriched.get(tokenKey(chain, t.address)) ?? 0) > ENRICH_EVERY_MS)
        .sort((a, b) => Number(!!a.pairAddress) - Number(!!b.pairAddress) || b.firstSeen - a.firstSeen)
        .slice(0, ENRICH_PER_CHAIN);
      if (!cands.length) continue;
      const pairs = await ds.pairsForTokens(chain, cands.map((t) => t.address));
      for (const t of cands) {
        this.lastEnriched.set(tokenKey(chain, t.address), now);
        const p = pairs.get(chain === 'solana' ? t.address : t.address.toLowerCase());
        if (p) this.applyPair(t, p);
        else if (t.onBondingCurve && t.marketCap) registry.upsert(chain, t.address, { priceUsd: t.marketCap / PUMP_SUPPLY });
      }
    }
    if (this.lastEnriched.size > 20_000) this.lastEnriched.clear();
  }

  private applyPair(t: TokenRow, p: ds.DsPair) {
    const f = ds.pairToFields(p);
    if (p.dexId !== 'pumpfun' && t.onBondingCurve) f.onBondingCurve = false;
    // keep richer pump.fun metadata if DexScreener lacks it
    if (!f.imageUrl) delete f.imageUrl;
    registry.upsert(t.chain, t.address, f);
  }

  // ------------------------------------------------------------ analysis pipeline
  private qualifies(t: TokenRow, now: number): boolean {
    if (!t.priceUsd) return false;
    const age = now - (t.pairCreatedAt ?? t.firstSeen);
    if (t.onBondingCurve) return (t.marketCap ?? 0) >= 8000 && age >= 60_000;
    return (t.liquidityUsd ?? 0) >= 2000;
  }

  async pipeline() {
    if (this.pipelineBusy || !engine.running) return;
    this.pipelineBusy = true;
    try {
      const now = Date.now();
      const chains = new Set(enabledChains());
      const cands = registry
        .all()
        .filter((t) => chains.has(t.chain) && this.qualifies(t, now) && now - (this.lastAnalyzed.get(tokenKey(t.chain, t.address)) ?? 0) > REANALYZE_MS)
        .filter((t) => !(t.status === 'rejected' && t.rejectReason?.startsWith('Twarda') && now - (this.lastAnalyzed.get(tokenKey(t.chain, t.address)) ?? 0) < 30 * 60_000))
        .sort((a, b) => (b.volume5m ?? 0) + (b.smartMoneyBuys * 1e5) - ((a.volume5m ?? 0) + a.smartMoneyBuys * 1e5))
        .slice(0, PIPELINE_BATCH);
      // 2 at a time
      for (let i = 0; i < cands.length; i += 2) await Promise.all(cands.slice(i, i + 2).map((t) => this.process(t)));
      if (this.lastAnalyzed.size > 20_000) this.lastAnalyzed.clear();
    } finally {
      this.pipelineBusy = false;
    }
  }

  private async process(t: TokenRow) {
    const k = tokenKey(t.chain, t.address);
    this.lastAnalyzed.set(k, Date.now());
    try {
      registry.upsert(t.chain, t.address, { status: t.status === 'bought' ? 'bought' : 'analyzing' });
      const sec = await getSecurity(t.chain, t.address);
      const ai = await analyze(t, sec);
      const smart = t.chain === 'solana' ? smartMoney.buysFor(t.address) : 0;
      registry.upsert(t.chain, t.address, { securityScore: sec.score, aiScore: ai.score });
      await engine.consider(t, sec, ai, smart);
      const primary = getSettings().primaryStrategy;
      let status: TokenRow['status'];
      let reason: string | undefined;
      if (engine.hasOpen(primary, t.address)) status = 'bought';
      else if (sec.hardFail) {
        status = 'rejected';
        reason = `Twarda blokada: ${sec.checks.find((c) => c.penalty >= 40)?.label ?? 'bezpieczeństwo'}`;
      } else if (ai.decision === 'skip') {
        status = 'rejected';
        reason = ai.risks[0];
      } else {
        status = 'watch';
        reason =
          entryBlockReason({ token: t, security: sec, analysis: ai, params: strategyParams(primary), smartMoneyBuys: smart, allowBondingCurve: getSettings().allowBondingCurve, maxTokenAgeMin: getSettings().maxTokenAgeMin }) ??
          (getSettings().autoTrade ? 'Limit ryzyka/pozycji lub cooldown' : 'Auto-trade wyłączony');
      }
      registry.upsert(t.chain, t.address, { status, rejectReason: reason });
      if (t.priceUsd) getDb().prepare('INSERT INTO price_ticks(key,t,price,liq,mc) VALUES(?,?,?,?,?)').run(k, Date.now(), t.priceUsd, t.liquidityUsd ?? null, t.marketCap ?? null);
    } catch (e) {
      registry.upsert(t.chain, t.address, { status: 'new' });
      log.debug({ token: t.symbol, err: (e as Error).message }, 'pipeline failed');
    }
  }

  // ------------------------------------------------------------ open-position monitor
  async monitor() {
    const open = [...engine.positions.values()];
    if (!open.length) return;
    const byChain = new Map<Chain, string[]>();
    for (const p of open) byChain.set(p.chain, [...new Set([...(byChain.get(p.chain) ?? []), p.address])]);
    const prices = new Map<string, { price: number; liquidityUsd?: number }>();
    for (const [chain, addrs] of byChain) {
      let pairs = new Map<string, ds.DsPair>();
      try {
        pairs = await ds.pairsForTokens(chain, addrs);
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'monitor: dexscreener failed');
      }
      const missing: string[] = [];
      for (const a of addrs) {
        const p = pairs.get(chain === 'solana' ? a : a.toLowerCase());
        const px = p ? Number(p.priceUsd) : NaN;
        if (p && px > 0) {
          prices.set(a, { price: px, liquidityUsd: p.liquidity?.usd });
          const t = registry.get(chain, a);
          if (t) this.applyPair(t, p);
        } else missing.push(a);
      }
      if (chain === 'solana' && missing.length) {
        try {
          const jp = await jup.prices(missing);
          for (const a of missing) if (jp[a]?.usdPrice) prices.set(a, { price: jp[a].usdPrice });
        } catch (e) {
          log.warn({ err: (e as Error).message }, 'monitor: jupiter price failed');
        }
      }
    }
    await engine.onPrices(prices, (addr) => registry.byAddress(addr));
  }

  // ------------------------------------------------------------ manual scan
  async scanOne(chain: Chain, address: string): Promise<TokenDetail> {
    address = address.trim();
    registry.upsert(chain, address, {}, 'manual-scan');
    try {
      const pairs = await ds.pairsForTokens(chain, [address]);
      const p = pairs.get(chain === 'solana' ? address : address.toLowerCase());
      if (p) this.applyPair(registry.get(chain, address)!, p);
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'scanOne: dexscreener failed');
    }
    const sec = await getSecurity(chain, address, { force: true });
    const token = registry.get(chain, address)!;
    const analysis = await analyze(token, sec);
    const upd = registry.upsert(chain, address, { securityScore: sec.score, aiScore: analysis.score });
    return { token: upd, security: sec, analysis, early: chain === 'solana' ? early.get(address) : null };
  }
}

export const scanner = new Scanner();
