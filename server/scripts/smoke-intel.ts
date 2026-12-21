// Live smoke test of discovery + security + analysis on real tokens (no trading).
import { openDb } from '../src/core/db.js';
import { sourceStatuses } from '../src/core/http.js';
import type { Chain } from '../src/core/types.js';
import { analyze } from '../src/intel/analyzer.js';
import { registry } from '../src/intel/registry.js';
import { getSecurity } from '../src/security/engine.js';
import * as ds from '../src/sources/dexscreener.js';
import * as jup from '../src/sources/jupiter.js';

openDb(':memory:');
await jup.solPrice();
const lists = [...(await ds.topBoosts()), ...(await ds.latestBoosts()), ...(await ds.latestProfiles())];
const sol = [...new Set(lists.filter((l) => l.chainId === 'solana').map((l) => l.tokenAddress))].slice(0, 3);
const evmL = lists.find((l) => ['base', 'bsc', 'ethereum'].includes(l.chainId));
const targets: [Chain, string][] = sol.map((a) => ['solana', a] as [Chain, string]);
if (evmL) targets.push([evmL.chainId as Chain, evmL.tokenAddress]);
for (const [chain, addr] of targets) {
  const pairs = await ds.pairsForTokens(chain, [addr]);
  const p = pairs.get(chain === 'solana' ? addr : addr.toLowerCase());
  const t = registry.upsert(chain, addr, p ? ds.pairToFields(p) : {}, 'smoke');
  const sec = await getSecurity(chain, addr);
  const ai = await analyze(t, sec);
  console.log(`\n=== ${chain} ${t.symbol} ${addr}`);
  console.log(`price=${t.priceUsd} liq=${t.liquidityUsd} mc=${t.marketCap} vol1h=${t.volume1h} chg5m=${t.priceChange5m}`);
  console.log(`SECURITY ${sec.score} ${sec.verdict} hardFail=${sec.hardFail} sources=${sec.sources.join(',')} top10=${sec.top10Pct?.toFixed(1)}`);
  for (const c of sec.checks) console.log(`  [${c.status}] ${c.label}: ${c.detail} (-${c.penalty})`);
  console.log(`AI ${ai.score} conf=${ai.confidence} decision=${ai.decision} size=$${ai.sizeUsd}`);
  console.log(`  reasons: ${ai.reasons.join(' | ')}`);
  console.log(`  risks: ${ai.risks.join(' | ')}`);
  if (ai.suspicious.length) console.log(`  suspicious: ${ai.suspicious.join(' | ')}`);
}
console.log('\nsources:', sourceStatuses().filter((s) => s.calls).map((s) => `${s.name}:${s.ok ? 'ok' : 'ERR ' + s.lastError}`).join('  '));
process.exit(0);
