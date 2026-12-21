import { requestBackup } from '../infra/stateBackup.js';
import { bus } from '../core/bus.js';
import { config } from '../core/config.js';
import { getDb, kvGet, kvSet } from '../core/db.js';
import { log } from '../core/log.js';
import type { AiAnalysis, EquityPoint, PortfolioSummary, Position, SecurityReport, TokenRow, Trade } from '../core/types.js';
import { round, uid } from '../core/util.js';
import { notify } from '../infra/notify.js';
import { simulateBuy, simulateSell, scaleFill, type Fill, type FillInput } from './broker.js';
import { entryBlockReason, evaluateExit, initialStop, pickSize } from './rules.js';
import { getSettings, STRATEGIES, strategyParams } from './settings.js';
import { BOT1_ID, bot1ExitSignal } from './bot1.js';
import { smartMoney } from '../intel/smartMoney.js';

interface PortfolioState {
  strategy: string;
  startingCapital: number;
  cash: number;
  realizedPnl: number;
  fees: number;
  wins: number;
  losses: number;
  peakEquity: number;
  maxDrawdownPct: number;
  dayKey: string;
  dayStartEquity: number;
  dailyLimitHit: boolean;
}

/** BOT 1 size limited to the allowed sizes and the global max. */
function botSize(want: number, sizes: number[], maxUsd: number): number {
  const allowed = sizes.filter((x) => x <= Math.min(maxUsd, 30) && x <= want).sort((a, b) => a - b);
  return allowed.length ? allowed[allowed.length - 1] : 0;
}

const ENTRY_GAP_MS = Number(process.env.ENTRY_GAP_SEC ?? 90) * 1000; // min gap between new entries per strategy
const dayKey = () => new Date().toISOString().slice(0, 10);

export class TradingEngine {
  portfolios = new Map<string, PortfolioState>();
  positions = new Map<string, Position>(); // open positions, all strategies
  private lastExit = new Map<string, number>(); // strategy:token -> ms (re-entry cooldown)
  private busy = new Set<string>(); // position ids being sold
  private lastEntry = new Map<string, number>(); // strategy -> ms, throttles entry bursts
  killSwitch = false;
  running = false; // never trades until started manually (persisted in kv 'bot')

  load() {
    for (const s of STRATEGIES) this.portfolios.set(s.id, kvGet<PortfolioState>(`portfolio:${s.id}`, this.freshPortfolio(s.id)));
    const rows = getDb().prepare("SELECT data FROM positions WHERE status='open'").all() as { data: string }[];
    for (const r of rows) {
      const p = JSON.parse(r.data) as Position;
      this.positions.set(p.id, p);
    }
    const st = kvGet('bot', { killSwitch: false, running: false });
    this.killSwitch = st.killSwitch;
    this.running = st.running;
    log.info({ open: this.positions.size }, 'engine: state restored');
  }

  private freshPortfolio(strategy: string): PortfolioState {
    const c = config.startingCapital;
    return { strategy, startingCapital: c, cash: c, realizedPnl: 0, fees: 0, wins: 0, losses: 0, peakEquity: c, maxDrawdownPct: 0, dayKey: dayKey(), dayStartEquity: c, dailyLimitHit: false };
  }

  saveBotState() {
    kvSet('bot', { killSwitch: this.killSwitch, running: this.running });
    requestBackup(); // pause/resume must survive restarts and redeploys
  }
  private savePortfolio(p: PortfolioState) {
    kvSet(`portfolio:${p.strategy}`, p);
  }
  private savePosition(p: Position) {
    getDb().prepare('INSERT INTO positions(id,strategy,status,data,opened_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data').run(p.id, p.strategy, p.status, JSON.stringify(p), p.openedAt);
  }
  private saveTrade(t: Trade) {
    getDb().prepare('INSERT INTO trades(id,strategy,position_id,time,data) VALUES(?,?,?,?,?)').run(t.id, t.strategy, t.positionId, t.time, JSON.stringify(t));
    bus.publish({ type: 'trade', data: t });
  }

  openFor(strategy: string) {
    return [...this.positions.values()].filter((p) => p.strategy === strategy);
  }
  hasOpen(strategy: string, address: string) {
    return this.openFor(strategy).some((p) => p.address === address);
  }

  summary(strategy: string): PortfolioSummary {
    const st = this.portfolios.get(strategy)!;
    const open = this.openFor(strategy);
    const positionsValue = open.reduce((a, p) => a + p.tokenAmount * p.currentPrice, 0);
    const unrealized = open.reduce((a, p) => a + p.unrealizedPnlUsd, 0);
    const equity = st.cash + positionsValue;
    const closed = (getDb().prepare("SELECT COUNT(*) c FROM positions WHERE strategy=? AND status='closed'").get(strategy) as { c: number }).c;
    const decided = st.wins + st.losses;
    return {
      strategy,
      startingCapital: st.startingCapital,
      cash: round(st.cash, 4),
      equity: round(equity, 4),
      positionsValue: round(positionsValue, 4),
      realizedPnl: round(st.realizedPnl, 4),
      unrealizedPnl: round(unrealized, 4),
      totalPnl: round(equity - st.startingCapital, 4),
      totalPnlPct: round(((equity - st.startingCapital) / st.startingCapital) * 100, 2),
      totalFees: round(st.fees, 4),
      openPositions: open.length,
      closedPositions: closed,
      wins: st.wins,
      losses: st.losses,
      winRate: decided ? round(st.wins / decided, 4) : 0,
      maxDrawdownPct: round(st.maxDrawdownPct, 2),
      todayPnl: round(equity - (st.dayKey === dayKey() ? st.dayStartEquity : equity), 4),
    };
  }

  /** Called for every analysed token. Primary strategy quotes for real; shadow strategies reuse that execution price. */
  async consider(token: TokenRow, sec: SecurityReport, ai: AiAnalysis, smartMoneyBuys: number): Promise<void> {
    if (this.killSwitch || !this.running) return;
    const s = getSettings();
    if (!s.chains[token.chain]) return;
    const price = token.priceUsd;
    if (!price) return;

    let primaryFill: Fill | null = null;
    // Primary first so its real quote can be reused.
    const order = [s.primaryStrategy, ...STRATEGIES.map((x) => x.id).filter((x) => x !== s.primaryStrategy)];
    for (const strat of order) {
      const isPrimary = strat === s.primaryStrategy;
      if (isPrimary && !s.autoTrade) continue;
      const params = strategyParams(strat);
      if (this.hasOpen(strat, token.address)) continue;
      const cd = this.lastExit.get(`${strat}:${token.address}`);
      if (cd && Date.now() - cd < s.reentryCooldownMin * 60_000) continue;
      const isBot1 = strat === BOT1_ID;
      const block = isBot1
        ? !ai.bot1
          ? 'brak oceny BOT 1'
          : ai.bot1.decision !== 'buy'
            ? ai.bot1.summary
            : token.onBondingCurve && !s.allowBondingCurve
              ? 'Bonding curve wyłączona'
              : null
        : entryBlockReason({ token, security: sec, analysis: ai, params, smartMoneyBuys, allowBondingCurve: s.allowBondingCurve, maxTokenAgeMin: s.maxTokenAgeMin });
      if (block) continue;

      const le = this.lastEntry.get(strat);
      if (le && Date.now() - le < ENTRY_GAP_MS) continue;
      const pf = this.portfolios.get(strat)!;
      this.rollDay(pf);
      if (pf.dailyLimitHit) continue;
      const open = this.openFor(strat);
      if (open.length >= params.maxOpenPositions) continue;
      const exposure = open.reduce((a, p) => a + p.costBasisUsd, 0);
      let size = isBot1 ? botSize(ai.bot1!.sizeUsd, s.positionSizes, s.maxPositionUsd) : pickSize(ai.score, sec.score, s.positionSizes, s.maxPositionUsd, params.sizeMultiplier, token.onBondingCurve);
      if (size <= 0 || exposure + size > s.maxExposureUsd || pf.cash < size) continue;
      if (size > 30) size = 30; // hard cap from spec

      const inp = this.fillInput(token, sec);
      let fill: Fill;
      try {
        if (!primaryFill) primaryFill = await simulateBuy(inp, size);
        fill = scaleFill(primaryFill, size);
      } catch (e) {
        log.warn({ token: token.symbol, err: (e as Error).message }, 'buy simulation failed');
        if (isPrimary) notify('warn', `Nie udało się wycenić zakupu ${token.symbol}`, (e as Error).message);
        return;
      }
      if (fill.priceImpactPct > 8) {
        if (isPrimary) notify('warn', `Pominięto ${token.symbol}`, `Price impact ${fill.priceImpactPct.toFixed(1)}% > 8% dla $${size}`);
        return;
      }
      this.lastEntry.set(strat, Date.now());
      this.open(strat, token, sec, ai, size, fill, isPrimary);
    }
  }

  private fillInput(token: TokenRow, sec?: SecurityReport): FillInput {
    return {
      chain: token.chain,
      address: token.address,
      marketPrice: token.priceUsd ?? 0,
      liquidityUsd: token.liquidityUsd,
      buyTaxPct: sec?.buyTax,
      sellTaxPct: sec?.sellTax,
      onBondingCurve: token.onBondingCurve,
    };
  }

  private open(strategy: string, token: TokenRow, sec: SecurityReport, ai: AiAnalysis, size: number, fill: Fill, isPrimary: boolean) {
    const params = strategyParams(strategy);
    const pf = this.portfolios.get(strategy)!;
    const plan = strategy === BOT1_ID && ai.bot1 ? ai.bot1.exitPlan : undefined;
    const p: Position = {
      id: uid(),
      strategy,
      chain: token.chain,
      address: token.address,
      symbol: token.symbol,
      name: token.name,
      imageUrl: token.imageUrl,
      status: 'open',
      openedAt: Date.now(),
      sizeUsd: size,
      entryPrice: fill.effPrice,
      currentPrice: token.priceUsd ?? fill.effPrice,
      peakPrice: fill.effPrice,
      initialTokenAmount: fill.tokens,
      tokenAmount: fill.tokens,
      costBasisUsd: size,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      pnlPct: 0,
      stopLossPrice: plan ? fill.effPrice * (1 - plan.stopLossPct / 100) : initialStop(fill.effPrice, params.stopLossPct, token.priceChange5m),
      trailingActive: false,
      takeProfits: (plan?.takeProfits ?? params.takeProfits).map((t) => ({ pct: t.pct, sellFraction: t.sellFraction, done: false })),
      feesUsd: fill.feeUsd,
      entryReason: plan ? ai.bot1!.entryReason : ai.reasons.slice(0, 4).join(' • '),
      securityScore: sec.score,
      aiScore: ai.score,
      confidence: ai.confidence,
      lastPriceAt: Date.now(),
      entryLiquidityUsd: token.liquidityUsd,
      liquidityUsd: token.liquidityUsd,
      ...(plan ? { exitPlan: { ...plan, takeProfits: plan.takeProfits.map((t) => ({ ...t })) }, bot1Score: ai.bot1!.score, scoreBreakdown: ai.bot1!.components, bot1Flags: [] } : {}),
    };
    this.markToMarket(p, p.currentPrice);
    pf.cash -= size;
    pf.fees += fill.feeUsd;
    this.positions.set(p.id, p);
    this.savePosition(p);
    this.savePortfolio(pf);
    const t: Trade = {
      id: uid(), positionId: p.id, strategy, chain: p.chain, address: p.address, symbol: p.symbol, side: 'buy', time: Date.now(),
      usdValue: fill.usdGross, tokenAmount: fill.tokens, price: fill.effPrice, feeUsd: fill.feeUsd, slippagePct: fill.slippagePct, priceImpactPct: fill.priceImpactPct,
      quoteSource: fill.source, reason: p.entryReason,
    };
    this.saveTrade(t);
    bus.publish({ type: 'position', data: p });
    if (isPrimary && plan) {
      notify('success', `KUPNO ${p.symbol} za $${size}`, `${p.entryReason}\nSlippage ${fill.slippagePct.toFixed(2)}%, impact ${fill.priceImpactPct.toFixed(2)}%, opłaty $${fill.feeUsd.toFixed(2)} (${fill.source}).${fill.note ? `\n${fill.note}` : ''}`);
    } else if (isPrimary) {
      notify('success', `KUPNO ${p.symbol} za $${size}`, `Security ${sec.score}/100, AI ${ai.score}/100, slippage ${fill.slippagePct.toFixed(2)}%, impact ${fill.priceImpactPct.toFixed(2)}% (${fill.source}).\nPowody: ${ai.reasons.slice(0, 3).join('; ')}${fill.note ? `\n${fill.note}` : ''}`);
    }
  }

  private markToMarket(p: Position, price: number) {
    p.currentPrice = price;
    p.lastPriceAt = Date.now();
    const value = p.tokenAmount * price;
    p.unrealizedPnlUsd = value - p.costBasisUsd;
    p.pnlPct = ((p.realizedPnlUsd + p.unrealizedPnlUsd) / p.sizeUsd) * 100;
  }

  /** Feed fresh prices: key = address. */
  async onPrices(prices: Map<string, { price: number; liquidityUsd?: number }>, tokenLookup: (addr: string) => TokenRow | undefined) {
    for (const p of [...this.positions.values()]) {
      const px = prices.get(p.address);
      if (!px || !(px.price > 0)) continue;
      this.markToMarket(p, px.price);
      const params = strategyParams(p.strategy);
      const r = evaluateExit(p, px.price, Date.now(), p.exitPlan ?? params);
      p.stopLossPrice = r.stopLossPrice;
      p.trailingActive = r.trailingActive;
      p.peakPrice = r.peakPrice;
      // Liquidity collapse = likely rug: exit everything
      const tok = tokenLookup(p.address);
      if (px.liquidityUsd) p.liquidityUsd = px.liquidityUsd;
      // BOT 1: a single bad price tick must not stop out a position (seen live: a glitch tick at -49% sold a
      // position that the real Jupiter quote valued at +17%). The stop needs a second tick below it, unless the
      // drop is so deep (> 2× stop) that waiting would be worse.
      if (p.exitPlan && r.actions.length === 1 && r.actions[0].tpIndex === undefined && r.actions[0].fraction === 1) {
        const drop = ((p.entryPrice - px.price) / p.entryPrice) * 100;
        if (!p.stopPendingAt && drop < p.exitPlan.stopLossPct * 2) {
          p.stopPendingAt = Date.now();
          r.actions = [];
        }
      } else if (p.stopPendingAt && !r.actions.length) p.stopPendingAt = undefined;
      const liqExit = p.exitPlan ? 0.65 : 0.4; // BOT 1 leaves earlier on a liquidity pull
      if (p.entryLiquidityUsd && px.liquidityUsd && px.liquidityUsd < p.entryLiquidityUsd * liqExit) r.actions = [{ fraction: 1, reason: `Płynność spadła >${Math.round((1 - liqExit) * 100)}% od wejścia (możliwy rug)` }];
      else if (p.exitPlan && !r.actions.length) {
        const sig = bot1ExitSignal(p, tok, p.chain === 'solana' ? smartMoney.sellsFor(p.address, Date.now() - p.openedAt) : 0);
        if (sig) {
          p.bot1Flags = [...(p.bot1Flags ?? []), sig.flag];
          // adaptive stop: after a fade signal the trailing stop tightens and arms immediately
          p.exitPlan = { ...p.exitPlan, trailingStopPct: Math.max(8, Math.round(p.exitPlan.trailingStopPct * 0.6)) };
          r.trailingActive = p.trailingActive = true;
          if (px.price > p.entryPrice) r.stopLossPrice = p.stopLossPrice = Math.max(p.stopLossPrice, p.entryPrice * 1.02); // protect the rest at break-even
          r.actions = [{ fraction: sig.fraction, reason: sig.reason }];
        }
      }
      if (r.actions.length && !this.busy.has(p.id)) await this.executeExits(p, r.actions, tok, px.liquidityUsd);
      else {
        this.savePosition(p);
        bus.publish({ type: 'position', data: p });
      }
    }
    this.snapshotRisk();
  }

  private async executeExits(p: Position, actions: { fraction: number; reason: string; tpIndex?: number }[], tok?: TokenRow, liq?: number) {
    this.busy.add(p.id);
    try {
      for (const a of actions) {
        if (p.status !== 'open') break;
        await this.sell(p, a.fraction, a.reason, tok, liq);
        if (a.tpIndex !== undefined) p.takeProfits[a.tpIndex].done = true;
      }
      if (p.status === 'open') this.savePosition(p);
    } finally {
      this.busy.delete(p.id);
    }
  }

  private primarySellCache = new Map<string, { at: number; fill: Fill; tokens: number }>();

  async sell(p: Position, fraction: number, reason: string, tok?: TokenRow, liq?: number): Promise<void> {
    const tokens = fraction >= 0.999 ? p.tokenAmount : p.tokenAmount * fraction;
    const closes = tokens >= p.tokenAmount * 0.999;
    const inp: FillInput = { chain: p.chain, address: p.address, marketPrice: p.currentPrice, liquidityUsd: liq ?? p.liquidityUsd ?? tok?.liquidityUsd, onBondingCurve: tok?.onBondingCurve };
    let fill: Fill;
    try {
      // Shadow strategies reuse a recent real quote ratio for the same token to respect API rate limits.
      const cached = this.primarySellCache.get(p.address);
      if (p.strategy !== getSettings().primaryStrategy && cached && Date.now() - cached.at < 20_000) {
        const ratio = tokens / cached.tokens;
        fill = { ...cached.fill, tokens, usdGross: cached.fill.usdGross * ratio };
      } else {
        fill = await simulateSell(inp, tokens, closes);
        this.primarySellCache.set(p.address, { at: Date.now(), fill, tokens });
      }
    } catch (e) {
      log.warn({ sym: p.symbol, err: (e as Error).message }, 'sell simulation failed, using market price with 5% penalty');
      const usdGross = tokens * p.currentPrice * 0.95;
      fill = { tokens, usdGross, feeUsd: 0.05, effPrice: usdGross / tokens, slippagePct: 5, priceImpactPct: 0, source: 'cpmm-model', note: 'brak wyceny, przyjęto -5%' };
    }
    const pf = this.portfolios.get(p.strategy)!;
    const costPart = p.costBasisUsd * (tokens / p.tokenAmount);
    const proceeds = fill.usdGross - fill.feeUsd;
    const pnl = proceeds - costPart;
    p.tokenAmount -= tokens;
    p.costBasisUsd -= costPart;
    p.realizedPnlUsd += pnl;
    p.feesUsd += fill.feeUsd;
    pf.cash += proceeds;
    pf.fees += fill.feeUsd;
    pf.realizedPnl += pnl;
    const t: Trade = {
      id: uid(), positionId: p.id, strategy: p.strategy, chain: p.chain, address: p.address, symbol: p.symbol, side: 'sell', time: Date.now(),
      usdValue: fill.usdGross, tokenAmount: tokens, price: fill.effPrice, feeUsd: fill.feeUsd, slippagePct: fill.slippagePct, priceImpactPct: fill.priceImpactPct,
      quoteSource: fill.source, reason, pnlUsd: round(pnl, 4),
    };
    this.saveTrade(t);
    if (closes || p.tokenAmount * p.currentPrice < 0.01) {
      p.status = 'closed';
      p.closedAt = Date.now();
      p.exitReason = reason;
      p.tokenAmount = 0;
      p.costBasisUsd = 0;
      p.unrealizedPnlUsd = 0;
      p.pnlPct = (p.realizedPnlUsd / p.sizeUsd) * 100;
      if (p.realizedPnlUsd >= 0) pf.wins++;
      else pf.losses++;
      this.positions.delete(p.id);
      this.lastExit.set(`${p.strategy}:${p.address}`, Date.now());
    } else {
      this.markToMarket(p, p.currentPrice);
    }
    this.savePosition(p);
    this.savePortfolio(pf);
    bus.publish({ type: 'position', data: p });
    if (p.strategy === getSettings().primaryStrategy) {
      notify(pnl >= 0 ? 'success' : 'warn', `SPRZEDAŻ ${p.symbol} ${closes ? '(całość)' : `(${Math.round(fraction * 100)}%)`}`, `${reason}. PnL ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}, slippage ${fill.slippagePct.toFixed(2)}% (${fill.source}).`);
    }
  }

  async closePosition(id: string, reason: string) {
    const p = this.positions.get(id);
    if (!p) throw new Error('pozycja nie istnieje lub jest zamknięta');
    await this.executeExits(p, [{ fraction: 1, reason }]);
  }

  private rollDay(pf: PortfolioState) {
    if (pf.dayKey !== dayKey()) {
      pf.dayKey = dayKey();
      pf.dayStartEquity = this.summary(pf.strategy).equity;
      pf.dailyLimitHit = false;
      this.savePortfolio(pf);
    }
  }

  private snapshotRisk() {
    const s = getSettings();
    for (const pf of this.portfolios.values()) {
      this.rollDay(pf);
      const sum = this.summary(pf.strategy);
      if (sum.equity > pf.peakEquity) pf.peakEquity = sum.equity;
      const dd = ((pf.peakEquity - sum.equity) / pf.peakEquity) * 100;
      if (dd > pf.maxDrawdownPct) pf.maxDrawdownPct = dd;
      if (!pf.dailyLimitHit && sum.todayPnl <= -s.dailyMaxLossUsd) {
        pf.dailyLimitHit = true;
        if (pf.strategy === s.primaryStrategy) notify('error', 'Dzienny limit straty osiągnięty', `Strata dzisiaj $${sum.todayPnl.toFixed(2)}. Nowe wejścia wstrzymane do północy (UTC).`);
      }
      this.savePortfolio(pf);
    }
    const prim = this.summary(s.primaryStrategy);
    bus.publish({ type: 'portfolio', data: prim });
  }

  recordEquity() {
    const t = Date.now();
    const ins = getDb().prepare('INSERT INTO equity(strategy,t,equity,cash,pnl) VALUES(?,?,?,?,?)');
    for (const s of this.portfolios.keys()) {
      const sum = this.summary(s);
      ins.run(s, t, sum.equity, sum.cash, sum.totalPnl);
      if (s === getSettings().primaryStrategy) bus.publish({ type: 'equity', data: { t, equity: sum.equity, cash: sum.cash, pnl: sum.totalPnl } });
    }
  }

  equityHistory(strategy: string, sinceMs: number): EquityPoint[] {
    return getDb().prepare('SELECT t,equity,cash,pnl FROM equity WHERE strategy=? AND t>=? ORDER BY t').all(strategy, sinceMs) as EquityPoint[];
  }

  /** EMERGENCY STOP: disable trading and liquidate every open paper position. */
  async emergencyStop(): Promise<number> {
    this.killSwitch = true;
    this.running = false;
    this.saveBotState();
    const all = [...this.positions.values()];
    for (const p of all) {
      try {
        await this.executeExits(p, [{ fraction: 1, reason: 'AWARYJNY STOP' }]);
      } catch (e) {
        log.error({ err: (e as Error).message }, 'emergency close failed');
      }
    }
    notify('error', 'AWARYJNY STOP', `Bot zatrzymany, zamknięto ${all.length} pozycji. Wznowienie tylko ręcznie (Start).`);
    return all.length;
  }

  resume() {
    this.killSwitch = false;
    this.running = true;
    this.saveBotState();
    notify('info', 'Bot wznowiony', 'Skanowanie i handel (paper) aktywne.');
  }
  pause() {
    this.running = false;
    this.saveBotState();
    notify('info', 'Bot wstrzymany', 'Nowe wejścia wstrzymane; otwarte pozycje są dalej zarządzane (SL/TP).');
  }

  /** Reset the virtual wallet: wipe positions/trades/equity and restore starting capital for all strategies. */
  resetWallet(capital = config.startingCapital) {
    const d = getDb();
    d.exec('DELETE FROM positions; DELETE FROM trades; DELETE FROM equity;');
    this.positions.clear();
    this.lastExit.clear();
    for (const s of STRATEGIES) {
      const p = this.freshPortfolio(s.id);
      p.startingCapital = capital;
      p.cash = capital;
      p.peakEquity = capital;
      p.dayStartEquity = capital;
      this.portfolios.set(s.id, p);
      this.savePortfolio(p);
    }
    this.recordEquity();
    notify('info', 'Portfel zresetowany', `Kapitał wirtualny: $${capital}.`);
  }

  listPositions(status: 'open' | 'closed', strategy?: string, limit = 200): Position[] {
    const strat = strategy ?? getSettings().primaryStrategy;
    if (status === 'open') return this.openFor(strat).sort((a, b) => b.openedAt - a.openedAt);
    const rows = getDb().prepare("SELECT data FROM positions WHERE strategy=? AND status='closed' ORDER BY opened_at DESC LIMIT ?").all(strat, limit) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data));
  }
  listTrades(strategy?: string, limit = 200): Trade[] {
    const strat = strategy ?? getSettings().primaryStrategy;
    const rows = getDb().prepare('SELECT data FROM trades WHERE strategy=? ORDER BY time DESC LIMIT ?').all(strat, limit) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data));
  }
  allClosed(strategy: string): Position[] {
    const rows = getDb().prepare("SELECT data FROM positions WHERE strategy=? AND status='closed'").all(strategy) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data));
  }
}

export const engine = new TradingEngine();
