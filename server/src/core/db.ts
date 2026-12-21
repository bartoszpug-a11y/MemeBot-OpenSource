import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type DB = Database.Database;
let db: DB | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (key TEXT PRIMARY KEY, chain TEXT, address TEXT, data TEXT NOT NULL, first_seen INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS tokens_updated ON tokens(updated_at);
CREATE TABLE IF NOT EXISTS security (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked_at INTEGER);
CREATE TABLE IF NOT EXISTS analysis (key TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS positions (id TEXT PRIMARY KEY, strategy TEXT, status TEXT, data TEXT NOT NULL, opened_at INTEGER);
CREATE INDEX IF NOT EXISTS positions_strategy ON positions(strategy, status);
CREATE TABLE IF NOT EXISTS trades (id TEXT PRIMARY KEY, strategy TEXT, position_id TEXT, time INTEGER, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS trades_strategy ON trades(strategy, time);
CREATE TABLE IF NOT EXISTS equity (strategy TEXT, t INTEGER, equity REAL, cash REAL, pnl REAL);
CREATE INDEX IF NOT EXISTS equity_strategy ON equity(strategy, t);
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, level TEXT, title TEXT, message TEXT, read INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS wallets (address TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS smart_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS test_archives (id TEXT PRIMARY KEY, started_at INTEGER, ended_at INTEGER, summary TEXT NOT NULL, positions TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS price_ticks (key TEXT, t INTEGER, price REAL, liq REAL, mc REAL);
CREATE INDEX IF NOT EXISTS price_ticks_key ON price_ticks(key, t);
`;

export function openDb(file?: string): DB {
  if (db) return db;
  const f = file ?? path.join(config.dataDir, 'bot.sqlite');
  if (f !== ':memory:') fs.mkdirSync(path.dirname(f), { recursive: true });
  db = new Database(f);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA);
  return db;
}
export function getDb(): DB {
  if (!db) return openDb();
  return db;
}
export function closeDb() {
  db?.close();
  db = null;
}

export function kvGet<T>(key: string, fallback: T): T {
  const r = getDb().prepare('SELECT value FROM kv WHERE key=?').get(key) as { value: string } | undefined;
  return r ? (JSON.parse(r.value) as T) : fallback;
}
export function kvDel(key: string) {
  getDb().prepare('DELETE FROM kv WHERE key=?').run(key);
}
export function kvSet(key: string, value: unknown) {
  getDb().prepare('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
}

/** Delete data older than retention to keep the DB small on a VPS. */
export function pruneOld() {
  const d = getDb();
  const day = 86_400_000;
  const t = Date.now();
  d.prepare('DELETE FROM price_ticks WHERE t < ?').run(t - 7 * day);
  d.prepare("DELETE FROM tokens WHERE updated_at < ? AND json_extract(data,'$.status') != 'bought'").run(t - 3 * day);
  d.prepare('DELETE FROM security WHERE checked_at < ?').run(t - 3 * day);
  d.prepare('DELETE FROM analysis WHERE created_at < ?').run(t - 3 * day);
  d.prepare('DELETE FROM smart_activity WHERE time < ?').run(t - 7 * day);
  d.prepare('DELETE FROM notifications WHERE time < ?').run(t - 14 * day);
}
