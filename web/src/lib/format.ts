import type { Chain } from '../types';

const SUB = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

function subscript(n: number): string {
  return String(n)
    .split('')
    .map((d) => SUB[Number(d)] ?? d)
    .join('');
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Token price formatting used in memecoin terminals.
 * 0.00000901 → "$0.0₅901" (subscript = number of zeros after the decimal point).
 */
export function fmtPrice(v: number | null | undefined, withSymbol = true): string {
  if (!isNum(v)) return '—';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  const pre = withSymbol ? '$' : '';
  if (a === 0) return `${pre}0`;
  if (a >= 1000) return `${sign}${pre}${a.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (a >= 1) return `${sign}${pre}${a.toFixed(a >= 100 ? 2 : 4).replace(/\.?0+$/, '')}`;
  if (a >= 0.0001) {
    // up to 4 significant digits
    const s = a.toPrecision(4);
    return `${sign}${pre}${String(Number(s))}`;
  }
  const zeros = -Math.floor(Math.log10(a)) - 1; // e.g. 9.01e-6 → 5 zeros after "0."
  const digits = Math.min(999, Math.round(a * 10 ** (zeros + 3))); // 3 significant digits
  const digitStr = String(digits).replace(/0+$/, '') || '0';
  return `${sign}${pre}0.0${subscript(zeros)}${digitStr}`;
}

/** USD money amounts like balances / PnL: $1,234.56 */
export function fmtUsd(v: number | null | undefined, opts: { sign?: boolean; decimals?: number } = {}): string {
  if (!isNum(v)) return '—';
  const d = opts.decimals ?? (Math.abs(v) >= 1000 ? 0 : 2);
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = v < 0 ? '-' : opts.sign && v > 0 ? '+' : '';
  return `${sign}$${s}`;
}

/** Compact: 12.3K, 4.5M, 1.2B */
export function fmtCompact(v: number | null | undefined, prefix = ''): string {
  if (!isNum(v)) return '—';
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  const units: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [n, u] of units) {
    if (a >= n) {
      const x = a / n;
      return `${sign}${prefix}${x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, '')}${u}`;
    }
  }
  return `${sign}${prefix}${a >= 10 ? a.toFixed(0) : a.toFixed(a >= 1 ? 1 : 2)}`;
}

export const fmtUsdCompact = (v: number | null | undefined) => fmtCompact(v, '$');

/** Percentage value already in percent units (12.5 → "+12.5%") */
export function fmtPct(v: number | null | undefined, opts: { sign?: boolean; decimals?: number } = {}): string {
  if (!isNum(v)) return '—';
  const sign = opts.sign !== false && v > 0 ? '+' : '';
  const a = Math.abs(v);
  const d = opts.decimals ?? (a >= 1000 ? 0 : a >= 100 ? 0 : 1);
  return `${sign}${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
}

/** Ratio 0..1 → "56%" */
export function fmtRatio(v: number | null | undefined, decimals = 0): string {
  if (!isNum(v)) return '—';
  return `${(v * 100).toFixed(decimals)}%`;
}

export function fmtNum(v: number | null | undefined, decimals = 0): string {
  if (!isNum(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: decimals });
}

/** "2 min temu" */
export function timeAgo(ms: number | null | undefined, now = Date.now()): string {
  if (!isNum(ms) || ms <= 0) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 5) return 'teraz';
  if (s < 60) return `${s} s temu`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min temu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} godz. temu`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 dzień temu' : `${d} dni temu`;
}

/** Short age: 45s, 12m, 3h, 2d */
export function fmtAge(ms: number | null | undefined, now = Date.now()): string {
  if (!isNum(ms) || ms <= 0) return '—';
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return h >= 10 || m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d`;
}

export function fmtDuration(sec: number | null | undefined): string {
  if (!isNum(sec)) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${Math.floor(sec % 60)}s`;
}

export function fmtDateTime(ms: number | null | undefined): string {
  if (!isNum(ms)) return '—';
  return new Date(ms).toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function fmtTime(ms: number | null | undefined): string {
  if (!isNum(ms)) return '—';
  return new Date(ms).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function shortAddr(a: string | null | undefined, n = 4): string {
  if (!a) return '—';
  if (a.length <= n * 2 + 1) return a;
  return `${a.slice(0, n)}…${a.slice(-n)}`;
}

export const pnlColor = (v: number | null | undefined) =>
  !isNum(v) || v === 0 ? 'text-muted' : v > 0 ? 'text-up' : 'text-down';

export const CHAIN_LABEL: Record<Chain, string> = {
  solana: 'Solana',
  base: 'Base',
  ethereum: 'Ethereum',
  bsc: 'BSC',
};

export const CHAIN_SHORT: Record<Chain, string> = {
  solana: 'SOL',
  base: 'BASE',
  ethereum: 'ETH',
  bsc: 'BSC',
};

const BUBBLE_CHAIN: Record<Chain, string> = { solana: 'sol', base: 'base', ethereum: 'eth', bsc: 'bsc' };

export const bubblemapsUrl = (chain: Chain, address: string) =>
  `https://app.bubblemaps.io/${BUBBLE_CHAIN[chain]}/token/${address}`;

export const dexscreenerUrl = (chain: Chain, address: string) => `https://dexscreener.com/${chain}/${address}`;

export function explorerAddressUrl(chain: Chain, address: string): string {
  switch (chain) {
    case 'solana':
      return `https://solscan.io/account/${address}`;
    case 'base':
      return `https://basescan.org/address/${address}`;
    case 'ethereum':
      return `https://etherscan.io/address/${address}`;
    case 'bsc':
      return `https://bscscan.com/address/${address}`;
  }
}

export function twitterUrl(v: string | undefined): string | undefined {
  if (!v) return undefined;
  if (/^https?:\/\//.test(v)) return v;
  return `https://x.com/${v.replace(/^@/, '')}`;
}

export const tokenKey = (t: { chain: Chain; address: string }) => `${t.chain}:${t.address}`;
