// Live smoke run of the full scanner pipeline for ~100 s on an in-memory DB (paper only).
import { openDb } from '../src/core/db.js';
import { sourceStatuses } from '../src/core/http.js';
import { pumpPortal } from '../src/sources/pumpportal.js';
import { early } from '../src/intel/early.js';
import { smartMoney } from '../src/intel/smartMoney.js';
import { scanner } from '../src/intel/scanner.js';
import { registry } from '../src/intel/registry.js';
import { engine } from '../src/trading/engine.js';
import { narratives } from '../src/intel/narratives.js';

const secs = Number(process.argv[2] ?? 100);
openDb(':memory:');
engine.load();
early.start();
smartMoney.start();
pumpPortal.start();
scanner.start();
setTimeout(() => {
  const all = registry.all();
  const by = (s: string) => all.filter((t) => t.status === s).length;
  console.log('tokens', all.length, 'scans', scanner.scansCompleted, 'early', early.all().length, { new: by('new'), watch: by('watch'), rejected: by('rejected'), bought: by('bought') });
  console.log('withPrice', all.filter((t) => t.priceUsd).length, 'analysed', all.filter((t) => t.aiScore !== null).length);
  for (const t of all.filter((t) => t.aiScore !== null).slice(0, 10)) console.log(' ', t.symbol, t.chain, 'sec', t.securityScore, 'ai', t.aiScore, t.status, '-', t.rejectReason);
  const e = early.all().sort((a, b) => b.buys - a.buys)[0];
  console.log('top early', e);
  console.log('narratives', narratives().slice(0, 6).map((n) => `${n.keyword}:${n.count}`).join(' '));
  console.log('positions', [...engine.positions.values()].map((p) => `${p.strategy}:${p.symbol}:$${p.sizeUsd}@${p.entryPrice}`));
  console.log(sourceStatuses().map((s) => `${s.name}:${s.calls}/${s.errors}${s.ok ? '' : ' ERR ' + s.lastError}`).join('  '));
  process.exit(0);
}, secs * 1000);
