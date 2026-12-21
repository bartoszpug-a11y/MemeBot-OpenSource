import { useMemo } from 'react';
import { Area, AreaChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { EquityPoint } from '../types';
import type { EquityRange } from '../lib/api';
import { fmtUsd } from '../lib/format';

const RANGE_MS: Record<EquityRange, number> = { '1h': 3600e3, '24h': 86400e3, '7d': 7 * 86400e3, all: Infinity };

function tickFmt(range: EquityRange) {
  return (t: number) => {
    const d = new Date(t);
    if (range === '1h' || range === '24h') return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' });
  };
}

export default function EquityChart({ points, range, baseline }: { points: EquityPoint[]; range: EquityRange; baseline?: number }) {
  const data = useMemo(() => {
    const from = Date.now() - RANGE_MS[range];
    return points.filter((p) => p.t >= from);
  }, [points, range]);

  const last = data[data.length - 1];
  const first = data[0];
  const up = last && first ? last.equity >= (baseline ?? first.equity) : true;
  const color = up ? '#16c784' : '#f6465d';
  const id = up ? 'eqUp' : 'eqDown';

  const [min, max] = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of data) {
      lo = Math.min(lo, p.equity);
      hi = Math.max(hi, p.equity);
    }
    if (baseline !== undefined) {
      lo = Math.min(lo, baseline);
      hi = Math.max(hi, baseline);
    }
    const pad = Math.max((hi - lo) * 0.12, hi * 0.002, 0.5);
    return [lo - pad, hi + pad];
  }, [data, baseline]);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.35} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          tickFormatter={tickFmt(range)}
          tick={{ fill: '#5f6b78', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          minTickGap={48}
        />
        <YAxis
          domain={[min, max]}
          tickFormatter={(v: number) => `$${v >= 1000 ? `${(v / 1000).toFixed(1)}K` : v.toFixed(0)}`}
          tick={{ fill: '#5f6b78', fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={48}
          orientation="right"
        />
        {baseline !== undefined && <ReferenceLine y={baseline} stroke="#3a4554" strokeDasharray="4 4" />}
        <Tooltip
          cursor={{ stroke: '#3a4554', strokeWidth: 1 }}
          content={({ active, payload }) => {
            const p = active && payload && payload.length ? (payload[0].payload as EquityPoint) : null;
            if (!p) return null;
            return (
              <div className="rounded-lg border border-line-2 bg-panel-3/95 px-3 py-2 text-[12px] shadow-xl backdrop-blur">
                <div className="text-dim">{new Date(p.t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>
                <div className="num font-semibold">{fmtUsd(p.equity)}</div>
                <div className={`num ${p.pnl >= 0 ? 'text-up' : 'text-down'}`}>PnL {fmtUsd(p.pnl, { sign: true })}</div>
                <div className="num text-muted">Gotówka {fmtUsd(p.cash)}</div>
              </div>
            );
          }}
        />
        <Area type="monotone" dataKey="equity" stroke={color} strokeWidth={2} fill={`url(#${id})`} isAnimationActive={false} dot={false} activeDot={{ r: 3 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
