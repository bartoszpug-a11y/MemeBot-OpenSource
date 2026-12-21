export function toCsv<T>(rows: T[], cols: { header: string; get: (r: T) => string | number | boolean | undefined | null }[]): string {
  const esc = (v: unknown) => {
    if (v === undefined || v === null) return '';
    const s = String(v);
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map((c) => esc(c.header)).join(',')];
  for (const r of rows) lines.push(cols.map((c) => esc(c.get(r))).join(','));
  return lines.join('\r\n');
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : '');
