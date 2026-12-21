import { useMemo } from 'react';
import { Area, AreaChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PriceTick } from '../types';
import { fmtPrice, fmtUsdCompact } from '../lib/format';

/** Token price history (ticks recorded by the scanner). Lazy-loaded with Recharts. */
export default function PriceChart({ ticks, entry }: { ticks: PriceTick[]; entry?: number }) {
  const data = useMemo(() => ticks.filter((t) => Number.isFinite(t.price) && t.price > 0), [ticks]);
  const first = data[0];
  const last = data[data.length - 1];
  const up = first && last ? last.price >= first.price : true;
  const color = up ? '#16c784' : '#f6465d';
  const id = up ? 'pxUp' : 'pxDown';
  const span = first && last ? last.t - first.t : 0;

  const [min, max] = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of data) {
      lo = Math.min(lo, p.price);
      hi = Math.max(hi, p.price);
    }
    if (entry !== undefined && entry > 0) {
      lo = Math.min(lo, entry);
      hi = Math.max(hi, entry);
    }
    const pad = (hi - lo) * 0.1 || hi * 0.02;
    return [Math.max(0, lo - pad), hi + pad];
  }, [data, entry]);

  const tick = (t: number) => {
    const d = new Date(t);
    return span > 36 * 3600e3
      ? d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' })
      : d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 6, right: 2, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.32} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          tickFormatter={tick}
          tick={{ fill: '#5f6b78', fontSize: 10 }}
          axisLine={false}
          tickLine={false}
          minTickGap={40}
        />
        <YAxis
          domain={[min, max]}
          tickFormatter={(v: number) => fmtPrice(v)}
          tick={{ fill: '#5f6b78', fontSize: 10 }}
          axisLine={false}
          tickLine={false}
          width={62}
          orientation="right"
        />
        {entry !== undefined && entry > 0 && (
          <ReferenceLine y={entry} stroke="#7c8cff" strokeDasharray="4 4" label={{ value: 'wejście', fill: '#7c8cff', fontSize: 10, position: 'insideTopLeft' }} />
        )}
        <Tooltip
          cursor={{ stroke: '#3a4554', strokeWidth: 1 }}
          content={({ active, payload }) => {
            const p = active && payload && payload.length ? (payload[0].payload as PriceTick) : null;
            if (!p) return null;
            return (
              <div className="rounded-lg border border-line-2 bg-panel-3/95 px-3 py-2 text-[12px] shadow-xl backdrop-blur">
                <div className="text-dim">{new Date(p.t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>
                <div className="num font-semibold">{fmtPrice(p.price)}</div>
                {p.mc !== null && <div className="num text-muted">MC {fmtUsdCompact(p.mc)}</div>}
                {p.liq !== null && <div className="num text-muted">Płynność {fmtUsdCompact(p.liq)}</div>}
              </div>
            );
          }}
        />
        <Area type="monotone" dataKey="price" stroke={color} strokeWidth={2} fill={`url(#${id})`} isAnimationActive={false} dot={false} activeDot={{ r: 3 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
