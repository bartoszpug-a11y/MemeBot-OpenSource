import { bus } from '../core/bus.js';
import { getDb } from '../core/db.js';
import type { Notification } from '../core/types.js';

type Sink = (n: Notification) => void;
const sinks: Sink[] = [];
export const addNotificationSink = (s: Sink) => sinks.push(s);

export function notify(level: Notification['level'], title: string, message: string): Notification {
  const time = Date.now();
  const r = getDb().prepare('INSERT INTO notifications(time,level,title,message,read) VALUES(?,?,?,?,0)').run(time, level, title, message);
  const n: Notification = { id: Number(r.lastInsertRowid), time, level, title, message, read: false };
  bus.publish({ type: 'notification', data: n });
  for (const s of sinks) {
    try {
      s(n);
    } catch {
      /* sink errors must never break the bot */
    }
  }
  return n;
}

export function listNotifications(limit = 100): Notification[] {
  const rows = getDb().prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit) as any[];
  return rows.map((r) => ({ ...r, read: !!r.read }));
}
export function markAllRead() {
  getDb().prepare('UPDATE notifications SET read=1 WHERE read=0').run();
}
