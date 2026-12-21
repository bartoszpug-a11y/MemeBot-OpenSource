// Self-analysis of the bot's own closed paper trades.
import type { InsightBucket, Insights, Position } from '../core/types.js';
import { round } from '../core/util.js';
import { engine } from '../trading/engine.js';
import { archivedClosed } from '../trading/testSession.js';

function bucketize(positions: Position[], dimension: string, labelOf: (p: Position) => string): InsightBucket[] {
  const groups = new Map<string, Position[]>();
  for (const p of positions) {
    const l = labelOf(p);
    groups.set(l, [...(groups.get(l) ?? []), p]);
  }
  return [...groups.entries()].map(([label, ps]) => {
    const wins = ps.filter((p) => p.realizedPnlUsd >= 0).length;
    return {
      dimension,
      label,
      trades: ps.length,
      winRate: round(wins / ps.length, 3),
      avgPnlPct: round(ps.reduce((a, p) => a + p.pnlPct, 0) / ps.length, 2),
      pnlUsd: round(ps.reduce((a, p) => a + p.realizedPnlUsd, 0), 2),
    };
  });
}

const range = (v: number, edges: number[]) => {
  for (let i = edges.length - 1; i >= 0; i--) if (v >= edges[i]) return i === edges.length - 1 ? `≥${edges[i]}` : `${edges[i]}–${edges[i + 1] - 1}`;
  return `<${edges[0]}`;
};

export function insights(strategy: string): Insights {
  // Current test + all archived tests: earlier mistakes keep informing the recommendations after a reset.
  const current = engine.allClosed(strategy);
  const archived = archivedClosed(strategy);
  const closed = [...current, ...archived];
  const buckets = [
    ...bucketize(closed, 'security', (p) => range(p.securityScore, [55, 65, 75, 85])),
    ...bucketize(closed, 'aiScore', (p) => range(p.aiScore, [55, 62, 70, 78, 86])),
    ...bucketize(closed, 'size', (p) => `$${p.sizeUsd}`),
    ...bucketize(closed, 'exitReason', (p) => (p.exitReason ?? '?').replace(/\s*\(.*\)$/, '')),
    ...bucketize(closed, 'hour', (p) => `${String(new Date(p.openedAt).getUTCHours()).padStart(2, '0')}:00 UTC`),
    ...bucketize(closed, 'chain', (p) => p.chain),
  ];
  const rec: string[] = [];
  const overall = closed.length ? closed.filter((p) => p.realizedPnlUsd >= 0).length / closed.length : 0;
  for (const b of buckets) {
    if (b.trades < 5) continue;
    if (b.dimension === 'security' && b.winRate < overall - 0.15 && b.pnlUsd < 0)
      rec.push(`Pozycje z security ${b.label} mają win rate ${(b.winRate * 100).toFixed(0)}% (średnio ${(overall * 100).toFixed(0)}%) – rozważ podniesienie minSecurityScore.`);
    if (b.dimension === 'aiScore' && b.winRate < overall - 0.15 && b.pnlUsd < 0)
      rec.push(`AI score ${b.label}: win rate ${(b.winRate * 100).toFixed(0)}%, PnL $${b.pnlUsd} – rozważ podniesienie minAiScore.`);
    if (b.dimension === 'exitReason' && /Time stop/i.test(b.label) && b.pnlUsd < 0)
      rec.push(`Time stop zamknął ${b.trades} pozycji ze stratą $${b.pnlUsd} – rozważ krótszy timeStopMin lub ostrzejsze wejścia.`);
    if (b.dimension === 'exitReason' && /Stop loss/i.test(b.label) && b.trades / closed.length > 0.5)
      rec.push(`Ponad połowa pozycji kończy się stop lossem – wejścia są za późne lub SL zbyt ciasny.`);
    if (b.dimension === 'size' && b.avgPnlPct < -10) rec.push(`Pozycje ${b.label} średnio ${b.avgPnlPct}% – rozważ mniejszą wielkość przy tych sygnałach.`);
  }
  if (closed.length < 10) rec.push(`Za mało zamkniętych transakcji (${closed.length}) na wiarygodne wnioski – potrzeba min. 10–20.`);
  if (archived.length) rec.push(`Analiza obejmuje ${current.length} transakcji z bieżącego testu i ${archived.length} z poprzednich (archiwum).`);
  return { strategy, totalClosed: closed.length, currentClosed: current.length, archivedClosed: archived.length, buckets, recommendations: rec };
}
