// Minimal in-memory GitHub contents API used to test the state backup lease/handoff protocol locally.
// node scripts/fake-github.mjs [port]  — logs every write as: WRITE <path> <commit message>
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const files = new Map(); // path -> { sha, content(base64) }
const blobs = new Map();
const port = Number(process.argv[2] ?? 19999);

createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj ?? {}));
    };
    if (/\/branches\//.test(url.pathname)) return send(200, { name: 'bot-state' });
    const blob = url.pathname.match(/\/git\/blobs\/(\w+)$/);
    if (blob) return blobs.has(blob[1]) ? send(200, { content: blobs.get(blob[1]) }) : send(404);
    const m = url.pathname.match(/\/contents\/(.+)$/);
    if (!m) return send(404, { message: 'not found' });
    const path = m[1];
    if (req.method === 'GET') {
      const f = files.get(path);
      if (!f) return send(404, { message: 'Not Found' });
      // like GitHub: no inline content for files > 1 MB
      return send(200, { sha: f.sha, content: f.content.length > 1_000_000 ? '' : f.content, download_url: 'x' });
    }
    if (req.method === 'PUT') {
      const b = JSON.parse(body);
      const cur = files.get(path);
      if (cur && b.sha !== cur.sha) return send(409, { message: `sha mismatch for ${path}` });
      if (!cur && b.sha) return send(422, { message: 'sha given for new file' });
      const sha = createHash('sha1').update(b.content + Date.now() + Math.random()).digest('hex');
      files.set(path, { sha, content: b.content });
      blobs.set(sha, b.content);
      console.log(`WRITE ${path} ${b.message}`);
      return send(cur ? 200 : 201, { content: { sha } });
    }
    send(405);
  });
}).listen(port, '127.0.0.1', () => console.log(`fake github on ${port}`));
