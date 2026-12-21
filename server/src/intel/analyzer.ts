// "AI" analysis: transparent weighted factor model on real market data, with optional LLM second opinion.
import { config } from '../core/config.js';
import { getDb } from '../core/db.js';
import { getJson, registerSource, setSourceEnabled } from '../core/http.js';
import { log } from '../core/log.js';
import type { AiAnalysis, Chain, SecurityReport, TokenRow } from '../core/types.js';
import { clamp, round, tokenKey } from '../core/util.js';
import { pickSize } from '../trading/rules.js';
import { evaluateBot1 } from '../trading/bot1.js';
import { getSettings, strategyParams } from '../trading/settings.js';
import { early } from './early.js';
import { narrativeBoost } from './narratives.js';
import { smartMoney } from './smartMoney.js';
import { socialFor } from '../sources/x.js';

registerSource('anthropic', 3000, !!config.anthropicApiKey, config.anthropicApiKey ? undefined : 'opcjonalne: brak ANTHROPIC_API_KEY');

const cache = new Map<string, AiAnalysis>();

export function cachedAnalysis(chain: Chain, address: string): AiAnalysis | null {
  const k = tokenKey(chain, address);
  const c = cache.get(k);
  if (c) return c;
  const row = getDb().prepare('SELECT data FROM analysis WHERE key=?').get(k) as { data: string } | undefined;
  if (!row) return null;
  const a = JSON.parse(row.data) as AiAnalysis;
  cache.set(k, a);
  return a;
}

interface Factor {
  name: string;
  value: number; // -1..1
  weight: number;
  note: string;
  known: boolean;
}

const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(0)}`);

export function factorModel(t: TokenRow, sec: SecurityReport, smartBuys: number) {
  const f: Factor[] = [];
  const reasons: string[] = [];
  const risks: string[] = [];
  const suspicious: string[] = [];
  const ea = t.chain === 'solana' && early.isLive(t.address) ? early.get(t.address) : null;
  const launch = t.chain === 'solana' && !ea ? early.get(t.address) : null;

  // Security
  f.push({ name: 'Bezpieczeństwo', value: clamp((sec.score - 60) / 40, -1, 1), weight: 15, note: `${sec.score}/100 (${sec.verdict})`, known: true });
  if (sec.score >= 75) reasons.push(`Wysoki wynik bezpieczeństwa ${sec.score}/100`);
  for (const c of sec.checks.filter((c) => c.status === 'fail').slice(0, 4)) risks.push(`${c.label}: ${c.detail}`);

  // Momentum 5m
  const c5 = t.priceChange5m;
  if (c5 !== undefined) {
    const v = c5 < -15 ? -1 : c5 < -5 ? -0.5 : c5 < 3 ? 0 : c5 <= 40 ? c5 / 40 : c5 <= 80 ? 0.5 : -0.5;
    f.push({ name: 'Momentum 5m', value: v, weight: 10, note: fmtPct(c5), known: true });
    if (v > 0.3) reasons.push(`Momentum 5m ${fmtPct(c5)}`);
    if (c5 > 80) risks.push(`Przegrzanie: ${fmtPct(c5)} w 5 min`);
    if (c5 < -15) risks.push(`Spadek ${fmtPct(c5)} w 5 min`);
  } else f.push({ name: 'Momentum 5m', value: 0, weight: 10, note: 'brak danych', known: false });

  // Momentum 1h
  const c1 = t.priceChange1h;
  if (c1 !== undefined) {
    const v = c1 < -30 ? -1 : c1 < -10 ? -0.5 : c1 < 5 ? 0 : c1 <= 150 ? Math.min(1, c1 / 100) : 0.2;
    f.push({ name: 'Momentum 1h', value: v, weight: 8, note: fmtPct(c1), known: true });
    if (v > 0.4) reasons.push(`Trend 1h ${fmtPct(c1)}`);
  } else f.push({ name: 'Momentum 1h', value: 0, weight: 8, note: 'brak danych', known: false });

  // Buy pressure
  const b5 = t.buys5m ?? 0;
  const s5 = t.sells5m ?? 0;
  if (b5 + s5 >= 10) {
    const r = b5 / (b5 + s5);
    const v = clamp((r - 0.5) * 2.5, -1, 1);
    f.push({ name: 'Presja kupujących', value: v, weight: 10, note: `${b5} kup / ${s5} sprz (5m)`, known: true });
    if (r > 0.62) reasons.push(`Przewaga kupujących ${b5}:${s5} (5m)`);
    if (r < 0.35) risks.push(`Przewaga sprzedających ${b5}:${s5} (5m)`);
    if (s5 > b5 * 3 && s5 > 30) suspicious.push('Masowa sprzedaż (sells ≫ buys)');
  } else f.push({ name: 'Presja kupujących', value: 0, weight: 10, note: `za mało transakcji (${b5 + s5})`, known: false });

  // Volume / liquidity
  const liq = t.liquidityUsd ?? 0;
  const v1 = t.volume1h ?? 0;
  if (liq > 0 && t.volume1h !== undefined) {
    const turn = v1 / liq;
    const v = turn < 0.2 ? -0.5 : turn < 0.5 ? 0 : turn <= 5 ? Math.min(1, turn / 3) : turn <= 12 ? 0.3 : -0.5;
    f.push({ name: 'Wolumen / płynność', value: v, weight: 8, note: `${turn.toFixed(2)}x (vol 1h ${usd(v1)})`, known: true });
    if (v >= 0.5) reasons.push(`Silny obrót: wolumen 1h ${usd(v1)} = ${turn.toFixed(1)}x płynności`);
    const tx1 = (t.buys1h ?? 0) + (t.sells1h ?? 0);
    if (turn > 12) suspicious.push(`Wolumen ${turn.toFixed(0)}x płynności – możliwy wash trading`);
    if (v1 > 50_000 && tx1 > 0 && v1 / tx1 > 3000) suspicious.push(`Średnia transakcja ${usd(v1 / tx1)} przy ${tx1} tx – podejrzanie duże pojedyncze transakcje`);
  } else f.push({ name: 'Wolumen / płynność', value: 0, weight: 8, note: 'brak danych', known: false });

  // Liquidity depth
  if (t.onBondingCurve) f.push({ name: 'Płynność', value: 0, weight: 6, note: 'bonding curve', known: true });
  else if (liq > 0) {
    const v = liq < 5000 ? -1 : liq < 10000 ? -0.3 : liq < 50000 ? 0.3 : liq < 200000 ? 0.7 : 1;
    f.push({ name: 'Płynność', value: v, weight: 6, note: usd(liq), known: true });
    if (liq < 5000) risks.push(`Bardzo niska płynność ${usd(liq)}`);
  } else f.push({ name: 'Płynność', value: 0, weight: 6, note: 'brak danych', known: false });
  if ((c5 ?? 0) > 50 && liq > 0 && liq < 15000) suspicious.push('Gwałtowny skok ceny przy niskiej płynności');

  // Age
  const created = t.pairCreatedAt ?? t.firstSeen;
  const ageMin = (Date.now() - created) / 60_000;
  const av = ageMin < 3 ? -0.3 : ageMin < 120 ? 1 : ageMin < 720 ? 0.3 : -0.3;
  f.push({ name: 'Wiek tokena', value: av, weight: 5, note: ageMin < 120 ? `${ageMin.toFixed(0)} min` : `${(ageMin / 60).toFixed(1)} h`, known: true });

  // Smart money
  f.push({ name: 'Smart money', value: smartBuys >= 2 ? 1 : smartBuys === 1 ? 0.6 : 0, weight: 12, note: `${smartBuys} śledzonych portfeli kupiło (30 min)`, known: true });
  if (smartBuys) reasons.push(`${smartBuys} portfel(e) smart money kupiły ten token`);

  // Narrative
  const nb = narrativeBoost(t);
  f.push({ name: 'Narracja', value: nb.score, weight: 5, note: nb.matched.length ? nb.matched.join(', ') : 'brak gorącej narracji', known: true });
  if (nb.matched.length) reasons.push(`Pasuje do gorącej narracji: ${nb.matched.join(', ')}`);

  // Socials (presence only – X API is paid)
  const sv = t.twitter && t.website ? 1 : t.twitter || t.telegram ? 0.5 : -0.5;
  f.push({ name: 'Social', value: sv, weight: 4, note: [t.twitter && 'X', t.telegram && 'TG', t.website && 'www'].filter(Boolean).join(', ') || 'brak linków', known: true });
  if (sv < 0) risks.push('Brak linków social/www');

  // Early-launch stats
  if (ea) {
    const ub = ea.uniqueBuyers;
    f.push({ name: 'Unikalni kupujący (start)', value: ub >= 50 ? 1 : ub >= 20 ? 0.5 : ub >= 8 ? 0 : -0.5, weight: 6, note: `${ub} portfeli`, known: true });
    if (ub >= 50) reasons.push(`${ub} unikalnych kupujących od startu`);
    f.push({ name: 'Zachowanie deva', value: ea.devSold ? -1 : 0.3, weight: 6, note: ea.devSold ? 'dev sprzedaje' : 'dev trzyma', known: true });
    if (ea.devSold) risks.push('Deweloper sprzedaje');
    if (ea.bundle.wallets >= 4) suspicious.push(`Bundle: ${ea.bundle.wallets} portfeli w 1. sekundzie`);
    if (ea.snipers.pctSupply > 15) suspicious.push(`Snajperzy mają ${ea.snipers.pctSupply.toFixed(0)}% podaży`);
  }

  if (launch) {
    if (launch.bundle.wallets >= 4) suspicious.push(`Bundle: ${launch.bundle.wallets} portfeli w slocie utworzenia (${launch.bundle.pctSupply.toFixed(0)}% podaży)`);
    if (launch.snipers.pctSupply > 15) suspicious.push(`Snajperzy kupili ${launch.snipers.pctSupply.toFixed(0)}% podaży w pierwszych slotach`);
  }

  // Boosts
  if (t.boosts) f.push({ name: 'DexScreener boost', value: 0.3, weight: 3, note: `${t.boosts} boostów (płatna promocja)`, known: true });

  const total = f.reduce((a, x) => a + x.value * x.weight, 0);
  const score = Math.round(clamp(50 + total, 0, 100));
  const knownW = f.filter((x) => x.known).reduce((a, x) => a + x.weight, 0);
  const allW = f.reduce((a, x) => a + x.weight, 0);
  const confidence = round(clamp((knownW / allW) * (1 - suspicious.length * 0.15), 0.05, 1), 2);
  return { factors: f, score, confidence, reasons, risks, suspicious, narratives: nb.matched };
}

export async function analyze(t: TokenRow, sec: SecurityReport): Promise<AiAnalysis> {
  const s = getSettings();
  const smartBuys = t.chain === 'solana' ? smartMoney.buysFor(t.address) : 0;
  const m = factorModel(t, sec, smartBuys);
  let decision: AiAnalysis['decision'];
  // Require a live demand signal: a safe but flat token is not a trade.
  const b5 = t.buys5m ?? 0;
  const s5 = t.sells5m ?? 0;
  const hasMomentum = smartBuys > 0 || (((t.priceChange5m ?? 0) > 2 || (t.priceChange1h ?? 0) > 10) && b5 >= s5);
  if (sec.hardFail) {
    decision = 'skip';
    m.risks.unshift('Twarda blokada bezpieczeństwa – nigdy nie kupujemy');
  } else if (m.score >= s.minAiScore && m.suspicious.length < 2 && m.confidence >= 0.5 && hasMomentum) decision = 'buy';
  else if (m.score >= s.minAiScore - 12) decision = 'watch';
  else decision = 'skip';

  if (decision === 'buy') m.reasons.unshift(`Wynik ${m.score}/100 ≥ próg ${s.minAiScore}, pewność ${(m.confidence * 100).toFixed(0)}%`);
  else if (decision === 'watch') m.risks.unshift(`Wynik ${m.score}/100 – obserwacja (próg ${s.minAiScore}${m.suspicious.length >= 2 ? ', podejrzana aktywność' : ''}${m.confidence < 0.5 ? ', za mało danych' : ''}${!hasMomentum ? ', brak momentum/popytu' : ''})`);
  else if (!sec.hardFail) m.risks.unshift(`Wynik ${m.score}/100 poniżej progu ${s.minAiScore}`);

  const params = strategyParams(s.primaryStrategy);
  const a: AiAnalysis = {
    chain: t.chain,
    address: t.address,
    score: m.score,
    confidence: m.confidence,
    decision,
    sizeUsd: decision === 'buy' ? pickSize(m.score, sec.score, s.positionSizes, s.maxPositionUsd, params.sizeMultiplier, t.onBondingCurve) : 0,
    reasons: m.reasons,
    risks: m.risks,
    factors: m.factors.map(({ name, value, weight, note }) => ({ name, value: round(value, 2), weight, note })),
    narratives: m.narratives,
    suspicious: m.suspicious,
    createdAt: Date.now(),
  };

  // X/Twitter check only for buy candidates (pay-per-read API, budgeted in sources/x.ts)
  if (decision === 'buy') {
    try {
      const soc = await socialFor(t);
      if (soc) {
        a.social = soc;
        if (soc.mentions === 0) {
          a.score = Math.max(0, a.score - 5);
          a.risks.push('X: brak wzmianek o tokenie w ostatnich 7 dniach');
          if (a.score < s.minAiScore) {
            a.decision = 'watch';
            a.sizeUsd = 0;
          }
        } else {
          const bonus = Math.min(6, soc.uniqueAuthors + Math.log10(1 + soc.engagement));
          a.score = Math.min(100, Math.round(a.score + bonus));
          a.reasons.push(`X: ${soc.mentions} wzmianek, ${soc.uniqueAuthors} autorów, ${soc.engagement} interakcji`);
        }
      }
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'X social check failed (ignored)');
    }
  }

  if (a.decision === 'buy' && config.anthropicApiKey && s.llmEnabled) {
    try {
      const llm = await llmReview(t, sec, a);
      if (llm) {
        a.llmSummary = llm.summary;
        if (llm.veto) {
          a.decision = 'watch';
          a.sizeUsd = 0;
          a.risks.unshift(`LLM veto: ${llm.summary}`);
        }
      }
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'LLM review failed (ignored)');
    }
  }

  // BOT 1 score and decision (real data only; computed for every token so the app can show it)
  const mon = t.chain === 'solana' ? smartMoney.monitorState() : { tracked: 0, monitoring: false };
  a.bot1 = evaluateBot1(t, sec, { ...mon, buys: smartBuys, sells: t.chain === 'solana' ? smartMoney.sellsFor(t.address) : 0 }, m.suspicious);

  const k = tokenKey(t.chain, t.address);
  cache.set(k, a);
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  getDb().prepare('INSERT INTO analysis(key,data,created_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, created_at=excluded.created_at').run(k, JSON.stringify(a), a.createdAt);
  return a;
}

async function llmReview(t: TokenRow, sec: SecurityReport, a: AiAnalysis): Promise<{ veto: boolean; summary: string } | null> {
  const facts = {
    token: { symbol: t.symbol, name: t.name, chain: t.chain, description: t.description?.slice(0, 300), priceChange5m: t.priceChange5m, priceChange1h: t.priceChange1h, liquidityUsd: t.liquidityUsd, volume1h: t.volume1h, marketCap: t.marketCap, buys5m: t.buys5m, sells5m: t.sells5m, onBondingCurve: t.onBondingCurve, socials: { twitter: !!t.twitter, website: !!t.website } },
    security: { score: sec.score, failed: sec.checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}: ${c.detail}`) },
    model: { score: a.score, reasons: a.reasons, risks: a.risks, suspicious: a.suspicious },
  };
  const r = await getJson<{ content: { type: string; text?: string }[] }>('anthropic', 'https://api.anthropic.com/v1/messages', {
    headers: { 'x-api-key': config.anthropicApiKey, 'anthropic-version': '2023-06-01' },
    body: {
      model: config.anthropicModel,
      max_tokens: 300,
      system:
        'Jesteś ostrożnym analitykiem ryzyka memecoinów. Oceniasz WYŁĄCZNIE podane fakty (paper trading, bez porad finansowych). Odpowiedz tylko JSON: {"veto": boolean, "summary": "2-3 zdania po polsku"}. Ustaw veto=true tylko przy wyraźnych sygnałach scamu lub manipulacji w danych.',
      messages: [{ role: 'user', content: JSON.stringify(facts) }],
    },
    timeoutMs: 20_000,
    retries: 0,
  });
  const text = r.content?.find((c) => c.type === 'text')?.text ?? '';
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  const j = JSON.parse(m[0]);
  return { veto: !!j.veto, summary: String(j.summary ?? '').slice(0, 500) };
}

export function setLlmAvailability() {
  setSourceEnabled('anthropic', !!config.anthropicApiKey, config.anthropicApiKey ? undefined : 'opcjonalne: brak ANTHROPIC_API_KEY');
}
