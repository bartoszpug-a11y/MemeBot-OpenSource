// Web Push for the installed PWA (iPhone: iOS 16.4+, app added to Home Screen). Replaces Telegram alerts.
import * as webpush from 'web-push';
import { config } from '../core/config.js';
import { createECDH, createHash } from 'node:crypto';
import { kvDel, kvGet, kvSet } from '../core/db.js';
import { log } from '../core/log.js';
import { markSource, registerSource } from '../core/http.js';
import type { Notification } from '../core/types.js';

registerSource('web-push', 0, true, 'powiadomienia PWA');

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  addedAt: number;
  ua?: string;
}

let configured = false;
let cached: { publicKey: string; privateKey: string; source: VapidSource } | null = null;
export type VapidSource = 'env-keys' | 'env-secret' | 'local';

/** P-256 key pair derived from any long secret phrase (VAPID_SECRET), so Render only needs one env var. */
export function vapidFromSecret(secret: string): { publicKey: string; privateKey: string } {
  const priv = createHash('sha256').update(`memebot-vapid:${secret}`).digest();
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(priv);
  return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: priv.toString('base64url') };
}

// Private VAPID keys live only in Render environment variables. Without them a local key is generated; it is
// excluded from the GitHub state backup, so after a redeploy devices have to enable notifications again.
function vapid(): { publicKey: string; privateKey: string; source: VapidSource } {
  if (cached) return cached;
  let k: { publicKey: string; privateKey: string };
  let source: VapidSource;
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    k = { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey };
    source = 'env-keys';
  } else if (config.vapidSecret.length >= 16) {
    k = vapidFromSecret(config.vapidSecret);
    source = 'env-secret';
  } else {
    let local = kvGet<{ publicKey: string; privateKey: string } | null>('vapid', null);
    if (!local) {
      local = webpush.generateVAPIDKeys();
      kvSet('vapid', local);
    }
    k = local;
    source = 'local';
  }
  if (source !== 'local') kvDel('vapid'); // drop the old locally stored private key
  // Subscriptions are bound to the public key: after a key change they can never work again.
  const prev = kvGet<string>('push:vapidPub', '');
  if (prev && prev !== k.publicKey && subs().length) {
    log.warn('VAPID key changed – old push subscriptions removed, enable notifications on the device again');
    kvSet('push:subs', []);
  }
  if (prev !== k.publicKey) kvSet('push:vapidPub', k.publicKey);
  cached = { ...k, source };
  return cached;
}
export const vapidSource = () => vapid().source;
function ensure() {
  if (configured) return;
  const k = vapid();
  webpush.setVapidDetails(config.vapidSubject, k.publicKey, k.privateKey);
  configured = true;
}

export const vapidPublicKey = () => vapid().publicKey;
const subs = () => kvGet<PushSub[]>('push:subs', []);

export function addSubscription(s: Omit<PushSub, 'addedAt'>) {
  const list = subs().filter((x) => x.endpoint !== s.endpoint);
  list.push({ ...s, addedAt: Date.now() });
  kvSet('push:subs', list.slice(-10));
}
export function removeSubscription(endpoint: string) {
  kvSet('push:subs', subs().filter((x) => x.endpoint !== endpoint));
}
export const subscriptionCount = () => subs().length;

export async function sendPush(title: string, body: string, opts: { tag?: string; url?: string } = {}): Promise<{ sent: number; failed: number }> {
  const list = subs();
  if (!list.length) return { sent: 0, failed: 0 };
  ensure();
  const payload = JSON.stringify({ title, body: body.slice(0, 300), tag: opts.tag, url: opts.url ?? '/' });
  let sent = 0;
  let failed = 0;
  for (const s of list) {
    try {
      await webpush.sendNotification(s, payload, { TTL: 3600, urgency: 'high' });
      sent++;
    } catch (e: any) {
      failed++;
      // 404/410 = subscription expired (app removed / permission revoked)
      if (e?.statusCode === 404 || e?.statusCode === 410) removeSubscription(s.endpoint);
      log.warn({ status: e?.statusCode, err: String(e?.body ?? e?.message).slice(0, 120) }, 'web push failed');
    }
  }
  markSource('web-push', failed === 0, failed ? `${failed} nieudanych` : undefined);
  return { sent, failed };
}

const LEVEL_ICON: Record<Notification['level'], string> = { info: 'ℹ️', success: '✅', warn: '⚠️', error: '🛑' };
export function notificationToPush(n: Notification) {
  void sendPush(`${LEVEL_ICON[n.level]} ${n.title}`, n.message, { tag: `n${n.id}` });
}
