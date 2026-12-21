import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import cors from '@fastify/cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { bus } from '../core/bus.js';
import { config } from '../core/config.js';
import { sourceStatuses } from '../core/http.js';
import type { BotStatus, Chain, StrategyInfo, WsMessage } from '../core/types.js';
import { CHAINS } from '../core/types.js';
import { engine } from '../trading/engine.js';
import { getSettings, setPrimaryStrategy, STRATEGIES, strategyParams, updateSettings } from '../trading/settings.js';
import { listNotifications, markAllRead } from '../infra/notify.js';
import { registry } from '../intel/registry.js';
import { cachedSecurity } from '../security/engine.js';
import { early } from '../intel/early.js';
import { smartMoney } from '../intel/smartMoney.js';
import { narratives } from '../intel/narratives.js';
import { cachedAnalysis } from '../intel/analyzer.js';
import { insights } from '../intel/insights.js';
import { armSessionOnStart, currentSession, listArchives, startNewTest } from '../trading/testSession.js';
import { backupInfo } from '../infra/stateBackup.js';
import { scanner } from '../intel/scanner.js';
import { getDb } from '../core/db.js';
import { runIntegrationTests } from '../infra/integrations.js';
import { integrationReport, lastIntegrationTestAt, runAndStoreIntegrationTests } from '../infra/integrationCatalog.js';
import { addSubscription, removeSubscription, sendPush, subscriptionCount, vapidPublicKey } from '../infra/push.js';

const startedAt = Date.now();

export function authToken(password: string): string {
  return crypto.createHmac('sha256', password).update('memecoin-bot').digest('hex');
}
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function tokenFrom(req: FastifyRequest): string {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  const q = (req.query as Record<string, string> | undefined)?.token;
  return q ?? '';
}
export function isAuthorized(req: FastifyRequest): boolean {
  if (!config.dashboardPassword) return true;
  return safeEqual(tokenFrom(req), authToken(config.dashboardPassword));
}

export function botStatus(): BotStatus {
  return {
    mode: 'paper',
    running: engine.running,
    killSwitch: engine.killSwitch,
    startedAt,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    lastScanAt: scanner.lastScanAt,
    tokensTracked: registry.size(),
    scansCompleted: scanner.scansCompleted,
    sources: sourceStatuses(),
    version: config.version,
  };
}

const solAddr = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const evmAddr = /^0x[0-9a-fA-F]{40}$/;
const chainSchema = z.enum(CHAINS as [Chain, ...Chain[]]);
const addrOk = (chain: Chain, a: string) => (chain === 'solana' ? solAddr.test(a) : evmAddr.test(a));

const tpSchema = z.object({ pct: z.number().positive().max(10000), sellFraction: z.number().positive().max(1) });
const settingsPatch = z
  .object({
    chains: z.object({ solana: z.boolean(), base: z.boolean(), ethereum: z.boolean(), bsc: z.boolean() }).partial(),
    autoTrade: z.boolean(),
    primaryStrategy: z.string(),
    positionSizes: z.array(z.number()).max(5),
    maxPositionUsd: z.number().min(5).max(30),
    maxOpenPositions: z.number().int().min(1).max(30),
    maxExposureUsd: z.number().min(5).max(100000),
    dailyMaxLossUsd: z.number().min(1).max(100000),
    minSecurityScore: z.number().min(0).max(100),
    minAiScore: z.number().min(0).max(100),
    minLiquidityUsd: z.number().min(0),
    maxTokenAgeMin: z.number().min(1),
    allowBondingCurve: z.boolean(),
    stopLossPct: z.number().min(1).max(95),
    trailingStopPct: z.number().min(1).max(95),
    takeProfits: z.array(tpSchema).max(5),
    timeStopMin: z.number().min(1).max(10080),
    slippageBps: z.number().min(10).max(5000),
    priorityFeeSol: z.number().min(0).max(0.1),
    evmGasUsd: z.object({ base: z.number().min(0), ethereum: z.number().min(0), bsc: z.number().min(0) }).partial(),
    reentryCooldownMin: z.number().min(0),
    telegramAlerts: z.boolean(),
    llmEnabled: z.boolean(),
  })
  .partial()
  .strict();

const rangeMs: Record<string, number> = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 };

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 256 * 1024 });
  if (process.env.NODE_ENV !== 'production') await app.register(cors, { origin: true });
  await app.register(websocket);

  // Auth guard for /api/*
  const PUBLIC = new Set(['/api/health', '/api/auth', '/api/login']);
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url.split('?')[0];
    if (!url.startsWith('/api/') || PUBLIC.has(url)) return;
    if (!isAuthorized(req)) return reply.code(401).send({ error: 'unauthorized' });
  });

  const loginHits = new Map<string, number[]>();
  app.get('/api/health', async () => ({ ok: true, uptimeSec: Math.round((Date.now() - startedAt) / 1000) }));
  app.get('/api/auth', async (req) => ({ required: !!config.dashboardPassword, ok: isAuthorized(req) }));
  app.post('/api/login', async (req, reply) => {
    const ip = req.ip;
    const t = Date.now();
    const hits = (loginHits.get(ip) ?? []).filter((x) => t - x < 60_000);
    if (hits.length >= 5) return reply.code(429).send({ error: 'Za dużo prób, spróbuj za minutę' });
    hits.push(t);
    loginHits.set(ip, hits);
    const body = z.object({ password: z.string().max(200) }).safeParse(req.body);
    if (!config.dashboardPassword) return { token: '' };
    if (!body.success || !safeEqual(authToken(body.data.password), authToken(config.dashboardPassword))) return reply.code(401).send({ error: 'Złe hasło' });
    return { token: authToken(config.dashboardPassword) };
  });

  app.get('/api/status', async () => botStatus());
  app.get('/api/portfolio', async (req) => {
    const q = req.query as { strategy?: string };
    return engine.summary(validStrategy(q.strategy));
  });
  app.get('/api/positions', async (req) => {
    const q = req.query as { status?: string; strategy?: string; limit?: string };
    const status = q.status === 'closed' ? 'closed' : 'open';
    return engine.listPositions(status, validStrategy(q.strategy), clampLimit(q.limit, 200));
  });
  app.get('/api/trades', async (req) => {
    const q = req.query as { strategy?: string; limit?: string };
    return engine.listTrades(validStrategy(q.strategy), clampLimit(q.limit, 200));
  });
  app.get('/api/equity', async (req) => {
    const q = req.query as { range?: string; strategy?: string };
    const since = q.range && rangeMs[q.range] ? Date.now() - rangeMs[q.range] : 0;
    const pts = engine.equityHistory(validStrategy(q.strategy), since);
    // Downsample to ≤ 600 points
    if (pts.length <= 600) return pts;
    const step = Math.ceil(pts.length / 600);
    return pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  });
  app.get('/api/tokens', async (req) => {
    const q = req.query as { view?: string; limit?: string; chain?: string };
    const view = q.view === 'trending' || q.view === 'watch' ? q.view : 'live';
    const chain = chainSchema.safeParse(q.chain).success ? (q.chain as Chain) : undefined;
    return registry.list(view, clampLimit(q.limit, 100), chain);
  });
  app.get('/api/tokens/:chain/:address', async (req, reply) => {
    const p = req.params as { chain: string; address: string };
    const c = chainSchema.safeParse(p.chain);
    if (!c.success || !addrOk(c.data, p.address)) return reply.code(400).send({ error: 'zły adres lub sieć' });
    return {
      token: registry.get(c.data, p.address) ?? null,
      security: cachedSecurity(c.data, p.address),
      analysis: cachedAnalysis(c.data, p.address),
      early: c.data === 'solana' ? early.get(p.address) : null,
    };
  });
  app.get('/api/narratives', async () => narratives());
  app.get('/api/smart-money', async () => ({ wallets: smartMoney.listWallets(), activity: smartMoney.activity(100) }));
  app.get('/api/strategies', async (): Promise<StrategyInfo[]> => {
    const prim = getSettings().primaryStrategy;
    return STRATEGIES.map((s) => ({ id: s.id, name: s.name, description: s.description, params: strategyParams(s.id), isPrimary: s.id === prim, summary: engine.summary(s.id) }));
  });
  app.get('/api/insights', async (req) => insights(validStrategy((req.query as { strategy?: string }).strategy)));
  app.get('/api/settings', async () => getSettings());
  app.get('/api/notifications', async (req) => listNotifications(clampLimit((req.query as { limit?: string }).limit, 100)));

  // Write endpoints
  app.post('/api/bot/start', async () => {
    armSessionOnStart();
    engine.resume();
    return botStatus();
  });
  app.post('/api/bot/pause', async () => {
    engine.pause();
    return botStatus();
  });
  app.post('/api/bot/stop', async () => ({ closed: await engine.emergencyStop() }));
  // Reset = start a new paper test: previous results are archived (kept for self-analysis), never deleted.
  app.post('/api/bot/reset', async (req, reply) => {
    const b = z.object({ capital: z.number().min(10).max(1_000_000).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'zły kapitał' });
    await startNewTest(b.data.capital ?? config.startingCapital);
    return engine.summary(getSettings().primaryStrategy);
  });
  app.get('/api/tests', async () => ({ current: currentSession(), archives: listArchives(), backup: backupInfo(), running: engine.running }));
  app.post('/api/tests/new', async (req, reply) => {
    const b = z
      .object({
        capital: z.number().min(10).max(1_000_000),
        durationHours: z.number().min(1).max(24 * 60).optional(),
        maxOpenPositions: z.number().int().min(1).max(30).optional(),
        confirm: z.literal(true),
      })
      .safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Podaj saldo 10–1 000 000 USD i potwierdź (confirm: true)' });
    const r = await startNewTest({ capital: b.data.capital, durationHours: b.data.durationHours, maxOpenPositions: b.data.maxOpenPositions });
    return { ...r, portfolio: engine.summary(getSettings().primaryStrategy) };
  });
  app.post('/api/positions/:id/close', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      await engine.closePosition(id, 'Zamknięta ręcznie');
      return { ok: true };
    } catch (e) {
      return reply.code(404).send({ error: (e as Error).message });
    }
  });
  app.put('/api/settings', async (req, reply) => {
    const b = settingsPatch.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'złe ustawienia', issues: b.error.issues.slice(0, 5) });
    if (b.data.primaryStrategy && b.data.primaryStrategy !== getSettings().primaryStrategy) {
      setPrimaryStrategy(b.data.primaryStrategy);
      delete b.data.primaryStrategy;
    }
    const patch = b.data as Parameters<typeof updateSettings>[0];
    if (b.data.evmGasUsd) patch.evmGasUsd = { ...getSettings().evmGasUsd, ...b.data.evmGasUsd };
    return updateSettings(patch);
  });
  app.post('/api/strategies/primary', async (req, reply) => {
    const b = z.object({ id: z.string() }).safeParse(req.body);
    if (!b.success || !STRATEGIES.some((s) => s.id === b.data.id)) return reply.code(400).send({ error: 'nieznana strategia' });
    return setPrimaryStrategy(b.data.id);
  });
  app.post('/api/security/scan', async (req, reply) => {
    const b = z.object({ chain: chainSchema, address: z.string().trim() }).safeParse(req.body);
    if (!b.success || !addrOk(b.data.chain, b.data.address)) return reply.code(400).send({ error: 'zły adres lub sieć' });
    try {
      return await scanner.scanOne(b.data.chain, b.data.address);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
  });
  app.post('/api/smart-money/wallets', async (req, reply) => {
    const b = z.object({ address: z.string().trim().regex(solAddr), label: z.string().max(40).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'zły adres portfela Solana' });
    return smartMoney.addWallet(b.data.address, b.data.label);
  });
  app.delete('/api/smart-money/wallets/:address', async (req) => {
    smartMoney.removeWallet((req.params as { address: string }).address);
    return { ok: true };
  });
  app.post('/api/notifications/read', async () => {
    markAllRead();
    return { ok: true };
  });

  // Integration self-test (runs server-side with the keys from .env; keys are never returned)
  app.post('/api/integrations/test', async (req) => {
    const only = (req.body as { only?: string } | undefined)?.only;
    return only ? runIntegrationTests(only) : runAndStoreIntegrationTests();
  });
  app.get('/api/integrations', async () => ({ at: Date.now(), lastTestAt: lastIntegrationTestAt(), integrations: integrationReport() }));

  // Price history for charts (recorded by the scanner for analysed tokens)
  app.get('/api/tokens/:chain/:address/ticks', async (req) => {
    const { chain, address } = req.params as { chain: string; address: string };
    const since = Date.now() - Math.min(Number((req.query as { hours?: string }).hours) || 24, 168) * 3600_000;
    return getDb().prepare('SELECT t, price, liq, mc FROM price_ticks WHERE key=? AND t>=? ORDER BY t').all(`${chain}:${address}`, since);
  });

  // Web Push (PWA notifications)
  const subSchema = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
  app.get('/api/push/key', async () => ({ publicKey: vapidPublicKey(), subscriptions: subscriptionCount() }));
  app.post('/api/push/subscribe', async (req, reply) => {
    const r = subSchema.safeParse(req.body);
    if (!r.success) return reply.code(400).send({ error: 'nieprawidłowa subskrypcja' });
    addSubscription({ ...r.data, ua: String(req.headers['user-agent'] ?? '').slice(0, 120) });
    return { ok: true, subscriptions: subscriptionCount() };
  });
  app.post('/api/push/unsubscribe', async (req) => {
    const ep = (req.body as { endpoint?: string } | undefined)?.endpoint;
    if (ep) removeSubscription(ep);
    return { ok: true };
  });
  app.post('/api/push/test', async () => sendPush('✅ MemeBot', 'Powiadomienia działają. Tak będą wyglądać alerty o transakcjach.', { tag: 'test' }));

  // WebSocket
  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (socket, req) => {
      if (!isAuthorized(req)) {
        socket.close(4401, 'unauthorized');
        return;
      }
      const send = (m: WsMessage) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(m));
      };
      send({ type: 'status', data: botStatus() });
      send({ type: 'portfolio', data: engine.summary(getSettings().primaryStrategy) });
      const onMsg = (m: WsMessage) => {
        // Only primary-strategy positions/trades go to the live feed
        if ((m.type === 'position' || m.type === 'trade') && m.data.strategy !== getSettings().primaryStrategy) return;
        send(m);
      };
      bus.on('ws', onMsg);
      const timer = setInterval(() => send({ type: 'status', data: botStatus() }), 5000);
      socket.on('close', () => {
        bus.off('ws', onMsg);
        clearInterval(timer);
      });
    });
  });

  // Static dashboard
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dist = path.resolve(here, '../../../web/dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: dist,
      wildcard: true, // serve files added by a rebuild without a restart; unknown paths fall through to the SPA handler
      // index.html, service worker and manifest must revalidate so PWA updates arrive; hashed assets cache forever
      setHeaders: (res, file) => {
        if (/(index\.html|sw\.js|manifest\.webmanifest)$/.test(file)) res.header('cache-control', 'no-cache');
        else if (file.includes(`${path.sep}assets${path.sep}`)) res.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async () => ({ ok: true, note: 'Dashboard nie jest zbudowany (npm run build w web/).' }));
  }

  return app;
}

function validStrategy(s?: string): string {
  return s && STRATEGIES.some((x) => x.id === s) ? s : getSettings().primaryStrategy;
}
function clampLimit(v: string | undefined, d: number): number {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.min(Math.floor(x), 1000) : d;
}
