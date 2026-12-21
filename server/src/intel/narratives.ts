// Narrative detection from real DEX/launchpad data (names, symbols, descriptions).
// X/Twitter search API is paid, so social signal = presence of a twitter link only.
import type { NarrativeRow, TokenRow } from '../core/types.js';
import { registry } from './registry.js';

const THEMES: Record<string, string[]> = {
  ai: ['ai', 'agent', 'agents', 'gpt', 'neural', 'bot', 'robot', 'agi', 'llm', 'neuralink'],
  dog: ['dog', 'doge', 'inu', 'shib', 'pup', 'puppy', 'wif', 'bonk', 'pes'],
  cat: ['cat', 'kitty', 'meow', 'popcat', 'kot'],
  frog: ['frog', 'pepe', 'kek', 'toad', 'zaba'],
  politics: ['trump', 'maga', 'biden', 'president', 'elect', 'vote'],
  elon: ['elon', 'musk', 'tesla', 'spacex', 'x'],
  anime: ['anime', 'waifu', 'chan', 'kun', 'manga'],
  btc: ['btc', 'bitcoin', 'sats', 'satoshi', 'ordinal', 'ordinals'],
  sol: ['sol', 'solana'],
  gaming: ['game', 'gaming', 'play', 'pixel', 'arcade'],
  food: ['pizza', 'burger', 'banana', 'coffee', 'taco'],
  money: ['money', 'rich', 'cash', 'gold', 'moon', 'pump', 'gem'],
};
const WORD_TO_THEME = new Map<string, string>();
for (const [theme, words] of Object.entries(THEMES)) for (const w of words) WORD_TO_THEME.set(w, theme);

const STOP = new Set(
  'the a an of and or to in on for is it this that with by be are was at as from coin token official community first new just only you your my our we i me not no all get will can has have his her its de la le el the of crypto memecoin meme solana sol fun pump pumpfun every powered through world best more than time like make about what when who why how one two now out up just only real live day here there they them their into over'.split(' '),
);

function words(t: TokenRow): string[] {
  const text = `${t.name} ${t.symbol} ${(t.description ?? '').slice(0, 200)}`.toLowerCase();
  return [...new Set(text.split(/[^a-z0-9ąćęłńóśźż]+/).filter((w) => w.length >= 2 && w.length <= 20))];
}

function keywordsOf(t: TokenRow): string[] {
  const out = new Set<string>();
  for (const w of words(t)) {
    const theme = WORD_TO_THEME.get(w);
    if (theme) out.add(theme);
    else if (!STOP.has(w) && w.length >= 3 && !/^\d+$/.test(w)) out.add(w);
  }
  return [...out];
}

let cache: { at: number; rows: NarrativeRow[] } = { at: 0, rows: [] };

export function narratives(): NarrativeRow[] {
  if (Date.now() - cache.at < 60_000) return cache.rows;
  const cutoff = Date.now() - 6 * 3600_000;
  const agg = new Map<string, { count: number; chg: number[]; vol: number; tokens: string[] }>();
  for (const t of registry.all()) {
    if (t.firstSeen < cutoff && t.updatedAt < cutoff) continue;
    for (const k of keywordsOf(t)) {
      const a = agg.get(k) ?? { count: 0, chg: [], vol: 0, tokens: [] };
      a.count++;
      if (t.priceChange1h !== undefined) a.chg.push(t.priceChange1h);
      a.vol += t.volume1h ?? 0;
      if (a.tokens.length < 8) a.tokens.push(t.symbol);
      agg.set(k, a);
    }
  }
  const rows: NarrativeRow[] = [...agg.entries()]
    .filter(([k, a]) => a.count >= 3 || (THEMES[k] && a.count >= 2))
    .map(([keyword, a]) => ({
      keyword,
      count: a.count,
      avgChange1h: a.chg.length ? Math.round((a.chg.reduce((x, y) => x + y, 0) / a.chg.length) * 10) / 10 : 0,
      volume1h: Math.round(a.vol),
      tokens: a.tokens,
    }))
    .sort((a, b) => b.count * Math.log10(10 + b.volume1h) - a.count * Math.log10(10 + a.volume1h))
    .slice(0, 30);
  cache = { at: Date.now(), rows };
  return rows;
}

/** 0..1 boost when a token matches a currently hot narrative (top 8 with positive 1h change). */
export function narrativeBoost(t: TokenRow): { score: number; matched: string[] } {
  const hot = narratives().slice(0, 8).filter((n) => n.avgChange1h > 0 || n.volume1h > 50_000);
  const kws = new Set(keywordsOf(t));
  const matched = hot.filter((n) => kws.has(n.keyword)).map((n) => n.keyword);
  return { score: Math.min(1, matched.length * 0.5), matched };
}
