import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { EventEmitter } from 'node:events';
import { config } from '../core/config.js';
import { log } from '../core/log.js';
import { markSource, registerSource } from '../core/http.js';

// PumpPortal free Data API (real-time pump.fun events): https://pumpportal.fun/data-api/real-time
// One connection only, multiple subscriptions on it.
// subscribeNewToken/subscribeMigration are free. subscribeTokenTrade/subscribeAccountTrade require
// connecting with an API key funded with >= 0.02 SOL (verified 2026-12). Without PUMPPORTAL_API_KEY the bot
// uses Solana RPC fallbacks for early-trade and wallet analysis.
registerSource('pumpportal', 0);
export const PUMPPORTAL_TRADES_ENABLED = !!process.env.PUMPPORTAL_API_KEY;

export interface PpCreate {
  signature: string;
  mint: string;
  traderPublicKey: string;
  txType: 'create';
  initialBuy: number;
  solAmount: number;
  bondingCurveKey: string;
  vTokensInBondingCurve: number;
  vSolInBondingCurve: number;
  marketCapSol: number;
  name: string;
  symbol: string;
  uri: string;
  pool?: string;
}

export interface PpTrade {
  signature: string;
  mint: string;
  traderPublicKey: string;
  txType: 'buy' | 'sell';
  tokenAmount: number;
  solAmount: number;
  newTokenBalance?: number;
  bondingCurveKey?: string;
  vTokensInBondingCurve?: number;
  vSolInBondingCurve?: number;
  marketCapSol: number;
  pool?: string;
}

export interface PpMigration {
  signature: string;
  mint: string;
  txType: 'migrate';
  pool?: string;
}

class PumpPortal extends EventEmitter {
  private ws: WebSocket | null = null;
  private tokenSubs = new Set<string>();
  private accountSubs = new Set<string>();
  private backoff = 1000;
  private stopped = false;
  connected = false;
  stats = { creates: 0, migrations: 0, trades: 0, reconnects: 0, lastMessageAt: 0, connectedAt: 0 };

  start() {
    if (config.disableNetwork) return;
    this.stopped = false;
    this.connect();
  }
  stop() {
    this.stopped = true;
    this.ws?.close();
  }

  private connect() {
    const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
    const url = 'wss://pumpportal.fun/api/data' + (process.env.PUMPPORTAL_API_KEY ? `?api-key=${process.env.PUMPPORTAL_API_KEY}` : '');
    const ws = new WebSocket(url, proxy ? { agent: new HttpsProxyAgent(proxy) } : {});
    this.ws = ws;
    let lastMsg = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastMsg > 90_000) {
        log.warn('pumpportal: no data for 90s, reconnecting');
        ws.terminate();
      }
    }, 15_000);

    ws.on('open', () => {
      this.connected = true;
      this.stats.connectedAt = Date.now();
      this.backoff = 1000;
      log.info('pumpportal: connected');
      this.send({ method: 'subscribeNewToken' });
      this.send({ method: 'subscribeMigration' });
      if (this.tokenSubs.size) this.send({ method: 'subscribeTokenTrade', keys: [...this.tokenSubs] });
      if (this.accountSubs.size) this.send({ method: 'subscribeAccountTrade', keys: [...this.accountSubs] });
    });
    ws.on('message', (raw) => {
      lastMsg = Date.now();
      this.stats.lastMessageAt = lastMsg;
      let m: any;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      markSource('pumpportal', true);
      if (m.message && /only available/i.test(m.message)) log.warn({ msg: m.message }, 'pumpportal: trade streams need a funded API key');
      if (m.txType === 'create') {
        this.stats.creates++;
        this.emit('create', m as PpCreate);
      } else if (m.txType === 'buy' || m.txType === 'sell') {
        this.stats.trades++;
        this.emit('trade', m as PpTrade);
      } else if (m.txType === 'migrate') {
        this.stats.migrations++;
        this.emit('migrate', m as PpMigration);
      }
    });
    ws.on('error', (e) => {
      markSource('pumpportal', false, e.message);
      log.warn({ err: e.message }, 'pumpportal error');
    });
    ws.on('close', () => {
      clearInterval(watchdog);
      this.connected = false;
      if (this.stopped) return;
      markSource('pumpportal', false, 'disconnected');
      this.stats.reconnects++;
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 60_000);
    });
  }

  private send(obj: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  watchTokens(mints: string[]) {
    if (!PUMPPORTAL_TRADES_ENABLED) return;
    const add = mints.filter((m) => !this.tokenSubs.has(m));
    if (!add.length) return;
    add.forEach((m) => this.tokenSubs.add(m));
    this.send({ method: 'subscribeTokenTrade', keys: add });
  }
  unwatchTokens(mints: string[]) {
    const rm = mints.filter((m) => this.tokenSubs.delete(m));
    if (rm.length) this.send({ method: 'unsubscribeTokenTrade', keys: rm });
  }
  watchAccounts(wallets: string[]) {
    if (!PUMPPORTAL_TRADES_ENABLED) return;
    const add = wallets.filter((w) => !this.accountSubs.has(w));
    if (!add.length) return;
    add.forEach((w) => this.accountSubs.add(w));
    this.send({ method: 'subscribeAccountTrade', keys: add });
  }
  unwatchAccounts(wallets: string[]) {
    const rm = wallets.filter((w) => this.accountSubs.delete(w));
    if (rm.length) this.send({ method: 'unsubscribeAccountTrade', keys: rm });
  }
  watchedTokenCount() {
    return this.tokenSubs.size;
  }
}

export const pumpPortal = new PumpPortal();
