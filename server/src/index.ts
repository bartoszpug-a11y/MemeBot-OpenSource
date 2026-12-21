import { readFileSync } from 'node:fs';
import { redact } from './core/redact.js';
import { config } from './core/config.js';
import { openDb, closeDb, getDb, pruneOld } from './core/db.js';
import { log } from './core/log.js';
import { engine } from './trading/engine.js';
import { getSettings } from './trading/settings.js';
import { addNotificationSink, notify } from './infra/notify.js';
import { notificationToTelegram, startTelegramCommands, telegramEnabled } from './infra/telegram.js';
import { notificationToPush } from './infra/push.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { handleCommand } from './infra/commands.js';
import { buildServer } from './api/server.js';
import { registry } from './intel/registry.js';
import { early } from './intel/early.js';
import { smartMoney } from './intel/smartMoney.js';
import { scanner } from './intel/scanner.js';
import { pumpPortal } from './sources/pumpportal.js';
import { startKeepAlive } from './infra/keepalive.js';
import { finalBackupAndRelease, isSuperseded, onSuperseded, requestBackup, restoreStateIfEmpty, setDiagnostics, startStateBackup } from './infra/stateBackup.js';
import { integrationReport, runAndStoreIntegrationTests } from './infra/integrationCatalog.js';
import { flushUsage } from './core/http.js';
import { applyResetRequest, startSessionTimer } from './trading/testSession.js';
import { applyBot1Preset } from './trading/settings.js';

let booted = false;

/** Tailscale/HTTPS status written by deploy/entrypoint.sh (no keys or certificate data). */
function tailscaleStatus(): Record<string, string> | null {
  try {
    const txt = readFileSync('/tmp/ts-status.env', 'utf8');
    return Object.fromEntries(txt.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), redact(l.slice(l.indexOf('=') + 1))]));
  } catch {
    return null;
  }
}

async function main() {
  log.info({ mode: config.tradingMode, dataDir: config.dataDir }, 'MEMECOIN BOT starting (paper trading only)');
  openDb();
  let restoreFailed = false;
  try {
    if (await restoreStateIfEmpty()) log.info('restored previous state (ephemeral disk host)');
  } catch (e) {
    restoreFailed = true;
    log.error({ err: (e as Error).message }, 'state restore failed, starting fresh');
  }
  pruneOld();
  engine.load();
  registry.load();
  // Never apply a pending reset on top of a failed restore (it would archive nothing and overwrite the backup).
  if (!restoreFailed) await applyResetRequest();
  // BOT 1 – Smart Money & Momentum becomes the primary strategy once (portfolio and pause state untouched)
  if (!restoreFailed && applyBot1Preset()) {
    log.info('BOT 1 preset applied (primary strategy bot1, 5–20 USD, max 5 open, daily loss 10 USD)');
    requestBackup();
  }
  const eq = getDb().prepare('SELECT COUNT(*) c FROM equity').get() as { c: number };
  if (!eq.c) engine.recordEquity();

  addNotificationSink((n) => {
    if (!getSettings().telegramAlerts || !telegramEnabled()) return;
    // Avoid spam: forward trades, warnings, errors and bot state changes only
    if (n.level === 'info' && !/Bot|STOP|Portfel|limit/i.test(n.title)) return;
    notificationToTelegram(n);
  });
  // PWA push notifications (primary channel): trades, warnings, errors, bot state
  addNotificationSink((n) => {
    if (n.level === 'info' && !/Bot|STOP|Portfel|limit/i.test(n.title)) return;
    notificationToPush(n);
  });

  early.start();
  smartMoney.start();
  pumpPortal.start();
  scanner.start();

  const app = await buildServer();
  let healthOnly: FastifyInstance | null = null;
  if (config.tailnetOnly) {
    // Dashboard only on loopback (published privately by `tailscale serve`); the public port answers health checks only.
    await app.listen({ port: config.internalPort, host: '127.0.0.1' });
    healthOnly = Fastify({ logger: false });
    healthOnly.get('/api/health', async () => ({ ok: true }));
    healthOnly.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'dashboard dostępny tylko przez Tailscale' }));
    await healthOnly.listen({ port: config.port, host: config.host });
    log.info(`tailnet-only: dashboard on 127.0.0.1:${config.internalPort}, public port ${config.port} serves /api/health only`);
  } else {
    await app.listen({ port: config.port, host: config.host });
    log.info(`dashboard: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
  }

  void startTelegramCommands(handleCommand);
  const pruneTimer = setInterval(() => {
    try {
      pruneOld();
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'prune failed');
    }
  }, 6 * 3600_000);
  pruneTimer.unref();
  startKeepAlive();
  setDiagnostics(() => ({ at: Date.now(), integrations: integrationReport(), tailscale: tailscaleStatus() }));
  startStateBackup();
  startSessionTimer();
  // Live integration self-test: 2 min after boot (sources warmed up) and then daily; cheapest calls only.
  const selfTest = () => {
    if (isSuperseded()) return;
    runAndStoreIntegrationTests()
      .then((r) => {
        log.info({ ok: r.filter((x) => x.ok).length, failed: r.filter((x) => x.ok === false).map((x) => x.id), skipped: r.filter((x) => x.ok === null).map((x) => x.id) }, 'integration self-test');
        requestBackup();
      })
      .catch((e) => log.warn({ err: (e as Error).message }, 'integration self-test failed'));
  };
  setTimeout(selfTest, 120_000).unref();
  setInterval(selfTest, 24 * 3600_000).unref();
  // A newer container (Render redeploy) took over the state: stop trading here; it continues from our handed-off state.
  onSuperseded((newOwner) => {
    engine.running = false;
    scanner.stop();
    pumpPortal.stop();
    log.warn({ newOwner }, 'superseded by a newer container: trading stopped here, state handed off');
  });

  booted = true;
  notify('info', 'Bot uruchomiony (paper trading)', `Stan: ${engine.killSwitch ? 'AWARYJNY STOP aktywny' : engine.running ? 'działa' : 'wstrzymany'}. Otwarte pozycje: ${engine.positions.size}.`);

  let shuttingDown = false;
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ sig }, 'shutting down');
    try {
      scanner.stop();
      pumpPortal.stop();
      engine.recordEquity();
      flushUsage();
      await finalBackupAndRelease().catch((e) => log.warn({ err: (e as Error).message }, 'final state backup failed'));
      await app.close();
      await healthOnly?.close();
    } catch (e) {
      log.error({ err: (e as Error).message }, 'error during shutdown');
    }
    closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

process.on('uncaughtException', (e) => {
  log.error({ err: e?.stack ?? String(e) }, 'uncaughtException');
  if (!booted) process.exit(1);
  try {
    notify('error', 'Błąd aplikacji', String(e?.message ?? e).slice(0, 300));
  } catch {
    /* ignore */
  }
});
process.on('unhandledRejection', (e) => {
  log.error({ err: (e as Error)?.stack ?? String(e) }, 'unhandledRejection');
  if (!booted) process.exit(1);
});

main().catch((e) => {
  log.fatal({ err: e?.stack ?? String(e) }, 'boot failed');
  process.exit(1);
});
