import { fetch } from 'undici';
import { dispatcher } from '../core/http.js';
import { log } from '../core/log.js';

// Free hosts like Render spin a service down after 15 min without inbound HTTP traffic.
// When KEEPALIVE_URL (or Render's RENDER_EXTERNAL_URL) is set, ping our own public /api/health every 10 min.
export function startKeepAlive() {
  const base = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL;
  if (!base) return;
  const url = base.replace(/\/$/, '') + '/api/health';
  const ping = () =>
    fetch(url, { dispatcher, signal: AbortSignal.timeout(20_000) })
      .then((r) => log.debug({ status: r.status }, 'keepalive'))
      .catch((e) => log.warn({ err: (e as Error).message }, 'keepalive failed'));
  setInterval(ping, 10 * 60_000).unref();
  log.info({ url }, 'keepalive enabled');
}
