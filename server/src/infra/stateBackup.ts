// Persist the essential bot state to a branch of the GitHub repo, for hosts with an ephemeral disk (Render Free).
// Enabled when STATE_GITHUB_TOKEN + STATE_GITHUB_REPO are set. Token: fine-grained PAT, this repo only, Contents: read & write.
//
// Single-writer protocol (fixes stale restores during Render zero-downtime deploys, where the old and the new
// container run at the same time and both used to write the snapshot):
//  - lease.json names the ONE container allowed to write state.json.gz (the owner).
//  - A new container claims the lease at boot, then waits (up to STATE_HANDOFF_WAIT_SEC) for the previous owner to
//    hand off: the old owner writes its final snapshot, marks the lease "handedOff" and stops writing/trading.
//  - Only then does the new container restore. A container that is no longer the owner never writes again, and
//    the owner re-asserts its own snapshot if anything else (e.g. an old-version container) overwrites it.
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fetch } from 'undici';
import { getDb, kvGet, kvSet } from '../core/db.js';
import { dispatcher } from '../core/http.js';
import { log } from '../core/log.js';
import { sleep } from '../core/util.js';

const TOKEN = process.env.STATE_GITHUB_TOKEN ?? '';
const REPO = process.env.STATE_GITHUB_REPO ?? ''; // owner/name
const BRANCH = process.env.STATE_GITHUB_BRANCH ?? 'bot-state';
const PATH = 'state.json.gz';
const LEASE = 'lease.json';
const API = process.env.STATE_GITHUB_API ?? 'https://api.github.com'; // overridable for tests
const HANDOFF_WAIT_MS = Number(process.env.STATE_HANDOFF_WAIT_SEC ?? 75) * 1000;
const LEASE_CHECK_MS = Number(process.env.STATE_LEASE_CHECK_SEC ?? 15) * 1000;

export const INSTANCE_ID = `${(process.env.RENDER_INSTANCE_ID ?? hostname()).slice(-12)}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
export const stateBackupEnabled = () => !!(TOKEN && REPO);

// Secrets never go to GitHub (the Web Push private key stays in env vars or the local DB).
const SECRET_KV = ['vapid'];

// Tables needed to resume: wallet, positions, history, settings, smart-money wallets, test archive.
const TABLES: { name: string; where?: string }[] = [
  { name: 'kv', where: `key NOT IN (${SECRET_KV.map((k) => `'${k}'`).join(',')})` },
  { name: 'positions' },
  { name: 'trades' },
  { name: 'equity' },
  { name: 'wallets' },
  { name: 'test_archives' },
  { name: 'notifications', where: 'id > (SELECT COALESCE(MAX(id),0) - 300 FROM notifications)' },
  { name: 'smart_activity', where: 'id > (SELECT COALESCE(MAX(id),0) - 500 FROM smart_activity)' },
];

export interface SnapshotMeta {
  v: 2;
  savedAt: number;
  writer: string;
  seq: number;
  sessionId?: string;
  handoffTo?: string;
}
interface Lease {
  owner: string;
  claimedAt: number;
  prevOwner?: string;
  handedOff?: boolean;
  handoffAt?: number;
  /** set by an owner that shut down cleanly after its final backup: the next container need not wait */
  released?: boolean;
}

async function gh(path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'memecoin-bot',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    dispatcher,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function ensureBranch() {
  const b = await gh(`/repos/${REPO}/branches/${BRANCH}`);
  if (b.status === 200) return;
  const repo = await gh(`/repos/${REPO}`);
  const def = repo.json?.default_branch ?? 'main';
  const ref = await gh(`/repos/${REPO}/git/ref/heads/${def}`);
  const r = await gh(`/repos/${REPO}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${BRANCH}`, sha: ref.json.object.sha } });
  if (r.status >= 300 && r.status !== 422) throw new Error(`create branch: ${r.status} ${r.json?.message}`);
}

// ---------- snapshot (de)serialisation ----------
let diagnostics: (() => unknown) | null = null;
/** Extra read-only data stored with each snapshot (e.g. integration status) for remote audits; never restored. */
export function setDiagnostics(fn: () => unknown) {
  diagnostics = fn;
}

export function dumpState(meta?: Partial<SnapshotMeta>): Buffer {
  const db = getDb();
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t.name] = db.prepare(`SELECT * FROM ${t.name}${t.where ? ` WHERE ${t.where}` : ''}`).all();
  const eq = out.equity as { strategy: string }[];
  if (eq.length > 12_000) {
    const step = Math.ceil(eq.length / 12_000);
    out.equity = eq.filter((_, i) => i % step === 0 || i === eq.length - 1);
  }
  const session = kvGet<{ id?: string } | null>('test:session', null);
  const m: SnapshotMeta = { v: 2, savedAt: Date.now(), writer: INSTANCE_ID, seq: 0, sessionId: session?.id, ...meta };
  let diag: unknown;
  try {
    diag = diagnostics?.();
  } catch {
    diag = undefined;
  }
  return gzipSync(Buffer.from(JSON.stringify({ ...m, meta: m, diagnostics: diag, tables: out })));
}

export function readMeta(buf: Buffer): SnapshotMeta | null {
  const d = JSON.parse(gunzipSync(buf).toString());
  return d.meta ?? null;
}

/** Load a dumpState() snapshot into the current DB (used on restore). */
export function loadState(buf: Buffer) {
  const db = getDb();
  const data = JSON.parse(gunzipSync(buf).toString()) as { tables: Record<string, Record<string, unknown>[]> };
  const tx = db.transaction(() => {
    for (const [name, rows] of Object.entries(data.tables)) {
      if (!TABLES.some((t) => t.name === name) || !rows.length) continue;
      const cols = Object.keys(rows[0]);
      const stmt = db.prepare(`INSERT OR REPLACE INTO ${name}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
      for (const r of rows) {
        if (name === 'kv' && SECRET_KV.includes(String(r.key))) continue;
        stmt.run(...cols.map((c) => r[c] as never));
      }
    }
  });
  tx();
}

// ---------- lease ----------
let leaseSha: string | undefined;
let myClaimAt = 0;
let superseded = false;
let supersededCb: ((newOwner: string) => void) | null = null;
export const isSuperseded = () => superseded;
export function onSuperseded(cb: (newOwner: string) => void) {
  supersededCb = cb;
}

async function readLease(): Promise<{ lease: Lease | null; sha?: string }> {
  const r = await gh(`/repos/${REPO}/contents/${LEASE}?ref=${BRANCH}`);
  if (r.status === 404) return { lease: null };
  if (r.status !== 200) throw new Error(`lease read: ${r.status} ${r.json?.message}`);
  return { lease: JSON.parse(Buffer.from(r.json.content, 'base64').toString()), sha: r.json.sha };
}

async function writeLease(lease: Lease, sha: string | undefined): Promise<boolean> {
  const r = await gh(`/repos/${REPO}/contents/${LEASE}`, {
    method: 'PUT',
    body: { message: `lease ${lease.owner}${lease.handedOff ? ' (handoff done)' : ''}`, content: Buffer.from(JSON.stringify(lease, null, 2)).toString('base64'), branch: BRANCH, sha },
  });
  if (r.status === 409 || r.status === 422) return false;
  if (r.status >= 300) throw new Error(`lease write: ${r.status} ${r.json?.message}`);
  leaseSha = r.json.content.sha;
  return true;
}

async function claimLease(): Promise<Lease | null> {
  for (let i = 0; i < 5; i++) {
    const { lease, sha } = await readLease();
    myClaimAt = Date.now();
    const ok = await writeLease({ owner: INSTANCE_ID, claimedAt: myClaimAt, prevOwner: lease?.owner }, sha);
    if (ok) return lease;
    await sleep(1000 * (i + 1));
  }
  throw new Error('could not claim state lease');
}

// ---------- snapshot read/write ----------
let lastSha: string | undefined;
let seq = 0;

async function readSnapshot(): Promise<{ buf: Buffer; sha: string } | null> {
  const cur = await gh(`/repos/${REPO}/contents/${PATH}?ref=${BRANCH}`);
  if (cur.status === 404) return null;
  if (cur.status !== 200) throw new Error(`state read: ${cur.status} ${cur.json?.message}`);
  let b64: string = cur.json.content ?? '';
  if (!b64) b64 = (await gh(`/repos/${REPO}/git/blobs/${cur.json.sha}`)).json.content; // files > 1 MB
  return { buf: Buffer.from(b64, 'base64'), sha: cur.json.sha };
}

async function remoteSha(): Promise<string | undefined> {
  const cur = await gh(`/repos/${REPO}/contents/${PATH}?ref=${BRANCH}`);
  return cur.status === 200 ? cur.json.sha : undefined;
}

async function writeSnapshot(extra: Partial<SnapshotMeta> = {}): Promise<void> {
  seq = Math.max(seq, kvGet<number>('backup:seq', 0)) + 1;
  kvSet('backup:seq', seq);
  const buf = dumpState({ seq, ...extra });
  const sha = lastSha ?? (await remoteSha());
  let r = await gh(`/repos/${REPO}/contents/${PATH}`, {
    method: 'PUT',
    body: { message: `bot state ${new Date().toISOString()} seq ${seq} ${INSTANCE_ID}`, content: buf.toString('base64'), branch: BRANCH, sha },
  });
  if (r.status === 409 || r.status === 422) {
    // Someone else wrote since our last write. We only get here while we hold the lease, so ours is authoritative.
    log.warn('state snapshot was changed by another writer – overwriting with the current owner state');
    r = await gh(`/repos/${REPO}/contents/${PATH}`, {
      method: 'PUT',
      body: { message: `bot state ${new Date().toISOString()} seq ${seq} ${INSTANCE_ID} (reassert)`, content: buf.toString('base64'), branch: BRANCH, sha: await remoteSha() },
    });
  }
  if (r.status >= 300) throw new Error(`state backup: ${r.status} ${r.json?.message}`);
  lastSha = r.json.content.sha;
  log.info({ bytes: buf.length, seq, handoffTo: extra.handoffTo }, 'state backed up to GitHub');
}

let owner = false;
let writing: Promise<void> | null = null;

/** Write the snapshot, but only while this container owns the lease. */
export async function backupState(): Promise<void> {
  if (!stateBackupEnabled() || superseded || !owner) return;
  while (writing) await writing.catch(() => {});
  writing = writeSnapshot();
  try {
    await writing;
  } finally {
    writing = null;
  }
}

let debounce: NodeJS.Timeout | null = null;
/** Back up soon (debounced): used after important changes such as pause/resume or a new test. */
export function requestBackup() {
  if (!stateBackupEnabled() || !owner || superseded) return;
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    debounce = null;
    backupState().catch((e) => log.warn({ err: (e as Error).message }, 'state backup failed'));
  }, 3000);
  debounce.unref?.();
}

/**
 * Boot: claim the lease, wait for the previous owner's handoff, then restore (only into an empty DB).
 * Returns true if a snapshot was restored.
 */
export async function restoreStateIfEmpty(): Promise<boolean> {
  if (!stateBackupEnabled()) return false;
  await ensureBranch();
  const prev = await claimLease();
  owner = true;
  log.info({ instance: INSTANCE_ID, prevOwner: prev?.owner }, 'state lease claimed');

  if (prev?.owner && prev.owner !== INSTANCE_ID && !prev.released) {
    const t0 = Date.now();
    let handed = false;
    while (Date.now() - t0 < HANDOFF_WAIT_MS) {
      const { lease } = await readLease().catch(() => ({ lease: null }));
      if (lease?.owner === INSTANCE_ID && lease.handedOff) {
        handed = true;
        break;
      }
      if (lease && lease.owner !== INSTANCE_ID) {
        // an even newer container took over while we were booting: let it own the state
        owner = false;
        superseded = true;
        log.warn({ newOwner: lease.owner }, 'another container claimed the state lease during boot');
        break;
      }
      await sleep(3000);
    }
    log.info({ handed, waitedMs: Date.now() - t0 }, handed ? 'previous container handed off its final state' : 'no handoff from previous container (old version or already stopped) – restoring latest snapshot');
  }

  const db = getDb();
  const has = (db.prepare('SELECT COUNT(*) c FROM kv').get() as { c: number }).c;
  if (has) return false;
  const snap = await readSnapshot();
  if (!snap) return false;
  lastSha = snap.sha;
  loadState(snap.buf);
  const meta = readMeta(snap.buf);
  seq = Math.max(meta?.seq ?? 0, kvGet<number>('backup:seq', 0));
  log.info({ writer: meta?.writer, seq: meta?.seq, savedAt: meta ? new Date(meta.savedAt).toISOString() : undefined, session: meta?.sessionId }, 'state restored from GitHub');
  return true;
}

/** Periodic tasks: lease watch (handoff / foreign writes) and regular backups. */
export function startStateBackup() {
  if (!stateBackupEnabled()) return;
  const mins = Number(process.env.STATE_BACKUP_MIN ?? 10);
  setInterval(() => backupState().catch((e) => log.warn({ err: (e as Error).message }, 'state backup failed')), mins * 60_000).unref();

  const watch = setInterval(async () => {
    if (superseded || !owner) return;
    try {
      const { lease, sha } = await readLease();
      if (lease && lease.owner !== INSTANCE_ID && lease.claimedAt >= myClaimAt) {
        // A newer container took over: write our final state for it, mark the handoff, then stop writing for good.
        log.warn({ newOwner: lease.owner }, 'newer container claimed the state lease – handing off');
        while (writing) await writing.catch(() => {});
        await writeSnapshot({ handoffTo: lease.owner });
        await writeLease({ ...lease, handedOff: true, handoffAt: Date.now() }, sha);
        superseded = true;
        owner = false;
        supersededCb?.(lease.owner);
        return;
      }
      if (lease?.owner === INSTANCE_ID) {
        leaseSha = sha;
        const rs = await remoteSha();
        if (lastSha && rs && rs !== lastSha) {
          log.warn('state snapshot overwritten by a container that is not the owner – restoring the owner state');
          await backupState();
        }
      }
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'state lease check failed');
    }
  }, LEASE_CHECK_MS);
  watch.unref();
  log.info({ repo: REPO, branch: BRANCH, everyMin: mins, instance: INSTANCE_ID }, 'state backup to GitHub enabled (single-writer lease)');
}

/** Graceful shutdown: final backup (owner only) and release the lease so the next container starts at once. */
export async function finalBackupAndRelease(): Promise<void> {
  if (!stateBackupEnabled() || superseded || !owner) return;
  await backupState();
  const { lease, sha } = await readLease();
  if (lease?.owner === INSTANCE_ID) await writeLease({ ...lease, released: true }, sha);
  owner = false;
}

export const backupInfo = () => ({ enabled: stateBackupEnabled(), instance: INSTANCE_ID, owner, superseded, seq });
