// BOT 1 – Smart Money & Momentum Trader (Solana, PAPER ONLY).
// Pure functions (unit-tested): 0–100 score from real data only, hard blockers, sizing 5–20 USD,
// a per-position exit plan (adaptive stop loss, dynamic take profit) and momentum-fade exits.
// Missing data is never invented: a component without data is shown as "brak danych" and left out of the
// weighted score; missing KEY security data blocks the buy.
import type { Position, SecurityReport, TokenRow } from '../core/types.js';

export const BOT1_ID = 'bot1';
export const BOT1_SIZES = [5, 10, 15, 20];
export const BOT1_MAX_USD = 20;
export const BOT1_MIN_SCORE = 70;

export interface Bot1Component {
  id: 'smart' | 'dev' | 'volume' | 'pressure' | 'concentration' | 'rug' | 'momentum';
  label: string;
  score: number | null; // 0..100, null = no data
  weight: number;
  note: string;
}

export interface Bot1ExitPlan {
  stopLossPct: number;
  trailingStopPct: number;
  timeStopMin: number;
  takeProfits: { pct: number; sellFraction: number }[];
}

export interface Bot1Eval {
  score: number; // 0..100
  confidence: number; // 0..1 share of weight with real data
  decision: 'buy' | 'watch' | 'skip';
  sizeUsd: number;
  components: Bot1Component[];
  blockers: string[];
  missingSecurity: string[];
  exitPlan: Bot1ExitPlan;
  entryReason: string;
  summary: string;
}

export interface SmartInput {
  tracked: number; // tracked wallets (manual + auto-discovered from real launches)
  buys: number; // distinct tracked wallets that bought in 30 min
  sells: number; // distinct tracked wallets that sold in 30 min
  monitoring: boolean; // a working data feed for tracked wallets exists
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(0)}`);

/** Security checks without which BOT 1 never buys. */
export const KEY_SECURITY_CHECKS: Record<string, string> = {
  mint: 'mint authority',
  freeze: 'freeze authority',
  top10: 'koncentracja holderów',
  liq: 'płynność',
  insiders: 'powiązane portfele (RugCheck)',
};

function check(sec: SecurityReport, id: string) {
  return sec.checks.find((c) => c.id === id);
}

export function missingKeySecurity(sec: SecurityReport): string[] {
  const out: string[] = [];
  for (const [id, label] of Object.entries(KEY_SECURITY_CHECKS)) {
    const c = check(sec, id);
    if (!c || c.status === 'unknown') out.push(label);
  }
  return out;
}

function smartComponent(s: SmartInput): Bot1Component {
  const base = { id: 'smart' as const, label: 'Smart money', weight: 20 };
  if (!s.monitoring || s.tracked === 0) return { ...base, score: null, note: 'brak danych: brak monitorowanych portfeli' };
  if (s.sells > 0 && s.sells >= s.buys) return { ...base, score: 10, note: `${s.sells} śledzonych portfeli sprzedaje (30 min)` };
  const score = s.buys >= 3 ? 100 : s.buys === 2 ? 90 : s.buys === 1 ? 72 : 40;
  return { ...base, score, note: s.buys ? `${s.buys} z ${s.tracked} śledzonych portfeli kupiło (30 min)` : `żaden z ${s.tracked} śledzonych portfeli nie kupił` };
}

function devComponent(sec: SecurityReport): Bot1Component {
  const ids = ['devsold', 'devbal', 'devserial', 'devbuy', 'insiders', 'snipers', 'bundle'];
  const cs = sec.checks.filter((c) => ids.includes(c.id) && c.status !== 'unknown');
  const base = { id: 'dev' as const, label: 'Deweloper i insiderzy', weight: 15 };
  if (!cs.length) return { ...base, score: null, note: 'brak danych o deweloperze i insiderach' };
  const pen = cs.reduce((a, c) => a + c.penalty, 0);
  const bad = cs.filter((c) => c.status !== 'pass').map((c) => c.detail);
  return { ...base, score: clamp(100 - pen * 2.5, 0, 100), note: bad.length ? bad.slice(0, 2).join('; ') : 'bez sygnałów ostrzegawczych' };
}

function volumeComponent(t: TokenRow): Bot1Component {
  const base = { id: 'volume' as const, label: 'Wolumen i płynność', weight: 15 };
  const liq = t.liquidityUsd ?? 0;
  if (t.volume1h === undefined || (!liq && !t.onBondingCurve)) return { ...base, score: null, note: 'brak danych o wolumenie lub płynności' };
  let s = 50;
  const notes: string[] = [];
  if (liq > 0) {
    const turn = t.volume1h / liq;
    s += turn < 0.2 ? -25 : turn < 0.5 ? -5 : turn <= 4 ? Math.min(25, turn * 8) : turn <= 10 ? 10 : -20;
    notes.push(`obrót ${turn.toFixed(1)}x płynności`);
    s += liq < 8000 ? -20 : liq < 20000 ? 0 : liq < 100000 ? 10 : 15;
    notes.push(`płynność ${usd(liq)}`);
  } else notes.push('bonding curve');
  if (t.volume5m !== undefined && t.volume1h > 0) {
    const accel = (t.volume5m * 12) / t.volume1h; // >1 = last 5 min faster than the hourly average
    s += accel >= 2 ? 15 : accel >= 1.2 ? 8 : accel < 0.4 ? -12 : 0;
    notes.push(`wolumen 5m ${accel.toFixed(1)}x średniej godzinowej`);
  }
  return { ...base, score: clamp(Math.round(s), 0, 100), note: notes.join(', ') };
}

function pressureComponent(t: TokenRow): Bot1Component {
  const base = { id: 'pressure' as const, label: 'Kupno / sprzedaż', weight: 15 };
  const b5 = t.buys5m ?? 0;
  const s5 = t.sells5m ?? 0;
  const b1 = t.buys1h ?? 0;
  const s1 = t.sells1h ?? 0;
  if (b5 + s5 < 10 && b1 + s1 < 30) return { ...base, score: null, note: `za mało transakcji (${b5 + s5} w 5 min)` };
  const r5 = b5 + s5 >= 10 ? b5 / (b5 + s5) : null;
  const r1 = b1 + s1 >= 30 ? b1 / (b1 + s1) : null;
  const r = r5 !== null && r1 !== null ? r5 * 0.65 + r1 * 0.35 : (r5 ?? r1)!;
  return { ...base, score: clamp(Math.round(50 + (r - 0.5) * 220), 0, 100), note: [r5 !== null && `5m ${b5}:${s5}`, r1 !== null && `1h ${b1}:${s1}`].filter(Boolean).join(', ') };
}

function concentrationComponent(sec: SecurityReport): Bot1Component {
  const base = { id: 'concentration' as const, label: 'Koncentracja w portfelach', weight: 10 };
  if (sec.top10Pct === null || sec.top10Pct === undefined) return { ...base, score: null, note: 'brak danych o holderach' };
  const top = sec.top10Pct;
  const max = sec.topHolders[0]?.pct ?? 0;
  let s = top <= 15 ? 100 : top <= 25 ? 85 : top <= 35 ? 60 : top <= 50 ? 30 : 5;
  if (max > 15) s -= 30;
  else if (max > 8) s -= 12;
  return { ...base, score: clamp(s, 0, 100), note: `top 10: ${top.toFixed(1)}%, największy: ${max.toFixed(1)}%` };
}

function rugComponent(sec: SecurityReport, suspicious: string[]): Bot1Component {
  const s = clamp(sec.score - suspicious.length * 12, 0, 100);
  return { id: 'rug', label: 'Ryzyko rug pulla i manipulacji', weight: 15, score: s, note: `bezpieczeństwo ${sec.score}/100${suspicious.length ? `; ${suspicious.slice(0, 2).join('; ')}` : ''}` };
}

function momentumComponent(t: TokenRow): Bot1Component {
  const base = { id: 'momentum' as const, label: 'Momentum i moment wejścia', weight: 10 };
  const c5 = t.priceChange5m;
  const c1 = t.priceChange1h;
  if (c5 === undefined && c1 === undefined) return { ...base, score: null, note: 'brak danych o cenie' };
  let s = 50;
  const notes: string[] = [];
  if (c5 !== undefined) {
    // sweet spot: rising but not vertical; chasing a candle >60% in 5 min is a late entry
    s += c5 < -10 ? -30 : c5 < 0 ? -10 : c5 < 3 ? 0 : c5 <= 30 ? 25 : c5 <= 60 ? 5 : -30;
    notes.push(`5m ${fmt(c5)}`);
  }
  if (c1 !== undefined) {
    s += c1 < -25 ? -20 : c1 < 0 ? -8 : c1 <= 150 ? 15 : c1 <= 400 ? 0 : -15;
    notes.push(`1h ${fmt(c1)}`);
  }
  return { ...base, score: clamp(Math.round(s), 0, 100), note: notes.join(', ') };
}

/** Volatility-based exit plan: wilder tokens get a wider stop and higher targets. */
export function exitPlanFor(t: TokenRow, score: number): Bot1ExitPlan {
  const vol = Math.max(Math.abs(t.priceChange5m ?? 0), Math.abs(t.priceChange1h ?? 0) / 3);
  const stop = Math.round(clamp(12 + vol * 0.4, 12, 30));
  const tp1 = Math.round(clamp(stop * 1.7, 25, 60));
  const tp2 = Math.round(tp1 * (score >= 82 ? 2.6 : 2.2));
  return {
    stopLossPct: stop,
    trailingStopPct: Math.round(clamp(stop * 0.9, 12, 25)),
    timeStopMin: 45,
    takeProfits: [
      { pct: tp1, sellFraction: 0.35 },
      { pct: tp2, sellFraction: 0.3 },
    ],
  };
}

export function sizeFor(score: number, sec: SecurityReport, confidence: number, smartBuys: number, t: TokenRow): number {
  let size = score >= 85 ? 20 : score >= 78 ? 15 : score >= 72 ? 10 : 5;
  if (size === 20 && smartBuys < 1 && score < 90) size = 15; // the maximum is reserved for smart-money confirmed setups
  if (sec.score < 75 || confidence < 0.75 || t.onBondingCurve) size = Math.min(size, 10);
  // keep the order small vs. the pool: at most 0.25% of liquidity (≈0.5% price impact on a constant-product pool)
  const liq = t.liquidityUsd ?? 0;
  if (liq > 0) while (size > 5 && size > liq * 0.0025) size = BOT1_SIZES[BOT1_SIZES.indexOf(size) - 1];
  return clamp(size, 5, BOT1_MAX_USD);
}

export function evaluateBot1(t: TokenRow, sec: SecurityReport, smart: SmartInput, suspicious: string[] = []): Bot1Eval {
  const components = [smartComponent(smart), devComponent(sec), volumeComponent(t), pressureComponent(t), concentrationComponent(sec), rugComponent(sec, suspicious), momentumComponent(t)];
  const known = components.filter((c) => c.score !== null);
  const kw = known.reduce((a, c) => a + c.weight, 0);
  const allW = components.reduce((a, c) => a + c.weight, 0);
  const score = kw ? Math.round(known.reduce((a, c) => a + (c.score as number) * c.weight, 0) / kw) : 0;
  const confidence = Math.round((kw / allW) * 100) / 100;
  const get = (id: Bot1Component['id']) => components.find((c) => c.id === id)!;

  const blockers: string[] = [];
  const missingSecurity = missingKeySecurity(sec);
  if (t.chain !== 'solana') blockers.push('BOT 1 handluje tylko na Solanie');
  if (sec.hardFail) blockers.push('Twarda blokada bezpieczeństwa');
  if (missingSecurity.length) blockers.push(`Brak kluczowych danych bezpieczeństwa: ${missingSecurity.join(', ')}`);
  if (sec.score < 60) blockers.push(`Bezpieczeństwo ${sec.score}/100 < 60`);
  // Pool liquidity that the creator can pull (seen in the live test: Meteora pool with 0% LP locked drained in 5 min)
  if (!t.onBondingCurve) {
    const lp = check(sec, 'lplock');
    const locked = sec.liquidity?.lpLockedPct;
    if (!lp || lp.status === 'unknown' || locked === undefined) blockers.push('Brak danych o blokadzie LP');
    else if (locked < 80) blockers.push(`LP zablokowane tylko w ${locked.toFixed(0)}% – właściciel może wycofać płynność`);
  }
  // Inconsistent feed data (seen live: $49.7M liquidity reported for a $6k market cap token)
  const liqNow = t.liquidityUsd ?? 0;
  if (t.marketCap && liqNow > t.marketCap * 1.5) blockers.push(`Niespójne dane: płynność ${usd(liqNow)} > kapitalizacja ${usd(t.marketCap)}`);
  if (sec.liquidity?.usd && liqNow && (sec.liquidity.usd > liqNow * 5 || liqNow > sec.liquidity.usd * 5)) blockers.push('Niespójne dane o płynności między źródłami');
  if (!t.onBondingCurve && (t.liquidityUsd ?? 0) < 5000) blockers.push(`Płynność ${usd(t.liquidityUsd ?? 0)} < $5k`);
  if (get('pressure').score === null && get('momentum').score === null) blockers.push('Brak danych rynkowych (transakcje, cena)');
  if ((get('pressure').score ?? 50) < 45) blockers.push(`Sprzedający przeważają (${get('pressure').note})`);
  if ((t.priceChange5m ?? 0) > 80) blockers.push(`Przegrzanie: ${fmt(t.priceChange5m!)} w 5 min – czekam na cofnięcie`);
  if (check(sec, 'devsold')?.status === 'warn' || check(sec, 'devsold')?.status === 'fail') blockers.push('Deweloper sprzedaje');
  if (smart.sells > 0 && smart.sells >= smart.buys) blockers.push('Śledzone portfele smart money sprzedają');
  if (suspicious.length >= 2) blockers.push(`Podejrzana aktywność: ${suspicious.slice(0, 2).join('; ')}`);
  if (confidence < 0.6) blockers.push(`Za mało danych (${Math.round(confidence * 100)}% wag)`);

  const hasMomentum = smart.buys > 0 || (((t.priceChange5m ?? 0) > 2 || (t.priceChange1h ?? 0) > 10) && (get('pressure').score ?? 0) >= 55);
  let decision: Bot1Eval['decision'] = 'skip';
  if (!blockers.length && score >= BOT1_MIN_SCORE && hasMomentum) decision = 'buy';
  else if (!sec.hardFail && score >= BOT1_MIN_SCORE - 12) decision = 'watch';
  if (!blockers.length && score >= BOT1_MIN_SCORE && !hasMomentum) blockers.push('Brak momentum ani zakupów smart money');

  const exitPlan = exitPlanFor(t, score);
  const sizeUsd = decision === 'buy' ? sizeFor(score, sec, confidence, smart.buys, t) : 0;
  const top = known
    .slice()
    .sort((a, b) => (b.score as number) * b.weight - (a.score as number) * a.weight)
    .slice(0, 4)
    .map((c) => `${c.label} ${c.score} (${c.note})`);
  const entryReason = `BOT 1: ocena ${score}/100 • ${top.join(' • ')} • plan: SL -${exitPlan.stopLossPct}%, TP +${exitPlan.takeProfits[0].pct}% / +${exitPlan.takeProfits[1].pct}%, trailing ${exitPlan.trailingStopPct}%`;
  const summary =
    decision === 'buy'
      ? `Kupno za $${sizeUsd}: ocena ${score}/100 ≥ ${BOT1_MIN_SCORE}, dane ${Math.round(confidence * 100)}%.`
      : blockers.length
        ? `Bez zakupu: ${blockers[0]}.`
        : `Bez zakupu: ocena ${score}/100 < ${BOT1_MIN_SCORE}.`;
  return { score, confidence, decision, sizeUsd, components, blockers, missingSecurity, exitPlan, entryReason, summary };
}

export interface FadeAction {
  fraction: number;
  reason: string;
  flag: 'fade' | 'smartExit';
}

/** Momentum-fade and smart-money exits for an open BOT 1 position (fractions of the remaining tokens). */
export function bot1ExitSignal(p: Position, t: TokenRow | undefined, smartSells: number): FadeAction | null {
  const gain = ((p.currentPrice - p.entryPrice) / p.entryPrice) * 100;
  const flags = p.bot1Flags ?? [];
  if (smartSells > 0 && !flags.includes('smartExit')) return { fraction: gain > 0 ? 0.5 : 1, reason: `Smart money sprzedaje (${smartSells} portf.) – ${gain > 0 ? 'realizuję połowę' : 'wychodzę'}`, flag: 'smartExit' };
  if (!t) return null;
  const b5 = t.buys5m ?? 0;
  const s5 = t.sells5m ?? 0;
  if (b5 + s5 >= 20 && b5 / (b5 + s5) < 0.35 && gain >= 15 && !flags.includes('fade')) return { fraction: 0.5, reason: `Momentum słabnie: sprzedający przeważają ${b5}:${s5} (5 min) przy ${fmt(gain)} – realizuję połowę`, flag: 'fade' };
  return null;
}
