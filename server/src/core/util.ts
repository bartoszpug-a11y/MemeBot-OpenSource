export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const now = () => Date.now();
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const n = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const x = Number(v);
  return Number.isFinite(x) ? x : undefined;
};
export const tokenKey = (chain: string, address: string) => `${chain}:${address}`;
