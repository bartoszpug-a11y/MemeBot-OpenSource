#!/usr/bin/env node
// Tailscale helper used by deploy/entrypoint.sh (plain Node, no app imports, safe to run before the bot starts).
//   node scripts/tsdiag.mjs dnsname                 -> prints this node's MagicDNS name (from `tailscale status --json` on stdin)
//   node scripts/tsdiag.mjs cert-info <file.crt>    -> subject / SAN / issuer / validity of a PEM certificate
//   node scripts/tsdiag.mjs tls-check <host> [proxyPort]
//        -> real TLS handshake to https://<host>:443 through tailscaled's outbound HTTP proxy, then GET /api/health
//   node scripts/tsdiag.mjs ca-check [host]         -> verify Let's Encrypt ACME TLS using ONLY the system CA store (like tailscaled)
//   node scripts/tsdiag.mjs free-name <name> <selfNodeId> -> optional (TS_API_KEY): remove an old device holding <name>
//   TLS private keys are never written anywhere outside the container.
import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

const [cmd, a1, a2] = process.argv.slice(2);
const out = (s) => process.stdout.write(`${s}\n`);

function readStdin() {
  return new Promise((res) => {
    let s = '';
    process.stdin.on('data', (d) => (s += d)).on('end', () => res(s));
  });
}

function certSummary(pem) {
  const c = new X509Certificate(pem);
  const left = Math.round((Date.parse(c.validTo) - Date.now()) / 86_400_000);
  return `subject=${c.subject.replace(/\n/g, ',')} san=${c.subjectAltName ?? '-'} issuer=${c.issuer.split('\n').find((l) => l.startsWith('O=')) ?? c.issuer.replace(/\n/g, ',')} validTo=${c.validTo} (${left} dni)`;
}

// ---------- TLS self-check through tailscaled --outbound-http-proxy-listen ----------
function tlsCheck(host, proxyPort) {
  return new Promise((resolve) => {
    const done = (ok, msg) => resolve({ ok, msg });
    const sock = netConnect(proxyPort, '127.0.0.1');
    sock.setTimeout(20_000, () => { sock.destroy(); done(false, 'timeout (20 s) przy łączeniu przez proxy tailscaled'); });
    sock.on('error', (e) => done(false, `proxy tailscaled niedostępne: ${e.message}`));
    sock.once('connect', () => sock.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`));
    let head = '';
    const onData = (d) => {
      head += d.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      sock.off('data', onData);
      const status = head.split(' ')[1];
      if (status !== '200') { sock.destroy(); return done(false, `CONNECT przez tailnet nieudany: ${head.split('\r\n')[0]}`); }
      const t = tlsConnect({ socket: sock, servername: host, ALPNProtocols: ['http/1.1'] });
      t.setTimeout(30_000, () => { t.destroy(); done(false, 'timeout handshake TLS (30 s) – certyfikat prawdopodobnie nie został wydany'); });
      t.on('error', (e) => done(false, `błąd TLS: ${e.code ?? ''} ${e.message}`));
      t.once('secureConnect', () => {
        const peer = t.getPeerX509Certificate?.();
        const info = `${t.getProtocol()} ${peer ? certSummary(peer.toString()) : ''} authorized=${t.authorized}${t.authorizationError ? ` (${t.authorizationError})` : ''}`;
        t.write(`GET /api/health HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
        let body = '';
        t.on('data', (d) => (body += d));
        t.on('end', () => done(t.authorized, `${info}; HTTP: ${body.split('\r\n')[0] || 'brak odpowiedzi'}`));
      });
    };
    sock.on('data', onData);
  });
}

// ---------- system CA store check (what tailscaled/Go uses for Let's Encrypt) ----------
function caCheck(host = 'acme-v02.api.letsencrypt.org') {
  const file = process.env.SSL_CERT_FILE || '/etc/ssl/certs/ca-certificates.crt';
  if (!existsSync(file)) return Promise.resolve({ ok: false, msg: `brak magazynu CA ${file} (zainstaluj ca-certificates)` });
  const ca = readFileSync(file, 'utf8');
  const n = (ca.match(/BEGIN CERTIFICATE/g) ?? []).length;
  return new Promise((resolve) => {
    const t = tlsConnect({ host, port: 443, servername: host, ca, rejectUnauthorized: true });
    t.setTimeout(15_000, () => { t.destroy(); resolve({ ok: false, msg: `${host}: timeout` }); });
    t.on('error', (e) => resolve({ ok: false, msg: `${host}: ${e.code ?? ''} ${e.message} (magazyn ${file}, ${n} certyfikatów)` }));
    t.once('secureConnect', () => { t.end(); resolve({ ok: true, msg: `${host} zweryfikowany przez ${file} (${n} certyfikatów CA)` }); });
  });
}

// ---------- optional: free the wanted hostname via the Tailscale API (TS_API_KEY) ----------
// Deletes OTHER devices whose MagicDNS name is <want>.* (an old container still holding the name after a redeploy).
async function freeName(want, selfNodeId) {
  const key = process.env.TS_API_KEY;
  if (!key) return 'pominięto (brak TS_API_KEY)';
  const h = { authorization: `Bearer ${key}` };
  const r = await fetch('https://api.tailscale.com/api/v2/tailnet/-/devices', { headers: h, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return `API Tailscale: HTTP ${r.status} (sprawdź TS_API_KEY, mógł wygasnąć)`;
  const { devices = [] } = await r.json();
  const holders = devices.filter((d) => (d.name ?? '').split('.')[0] === want && d.nodeId !== selfNodeId);
  if (!holders.length) return 'nazwa wolna';
  const res = [];
  for (const d of holders) {
    const del = await fetch(`https://api.tailscale.com/api/v2/device/${d.nodeId}`, { method: 'DELETE', headers: h, signal: AbortSignal.timeout(15_000) });
    res.push(`${d.name} (ostatnio ${d.lastSeen ?? '?'}): ${del.ok ? 'usunięty' : `HTTP ${del.status}`}`);
  }
  return `usunięto stary węzeł: ${res.join('; ')}`;
}

try {
  if (cmd === 'dnsname') {
    const s = JSON.parse(await readStdin());
    out((s.Self?.DNSName ?? '').replace(/\.$/, ''));
  } else if (cmd === 'backend-state') {
    const s = JSON.parse(await readStdin());
    out(s.BackendState ?? '');
  } else if (cmd === 'cert-info') {
    out(certSummary(readFileSync(a1, 'utf8')));
  } else if (cmd === 'tls-check') {
    const r = await tlsCheck(a1, Number(a2 ?? 1056));
    out(`${r.ok ? 'OK' : 'BŁĄD'}: ${r.msg}`);
    process.exitCode = r.ok ? 0 : 1;
  } else if (cmd === 'self-id') {
    const s = JSON.parse(await readStdin());
    out(s.Self?.ID ?? '');
  } else if (cmd === 'ca-check') {
    const r = await caCheck(a1);
    out(`${r.ok ? 'OK' : 'BŁĄD'}: ${r.msg}`);
    process.exitCode = r.ok ? 0 : 1;
  } else if (cmd === 'free-name') {
    out(await freeName(a1, a2));
  } else {
    out('usage: tsdiag.mjs dnsname|self-id|backend-state|cert-info|tls-check|ca-check|free-name');
    process.exitCode = 2;
  }
} catch (e) {
  out(`błąd: ${e?.message ?? e}`);
  process.exitCode = 1;
}
