// Never let secret values (API keys, tokens, passwords) reach logs, error messages or the app.
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|AUTHKEY|BEARER)/i;

let secrets: string[] | null = null;
function list(): string[] {
  if (!secrets) {
    secrets = Object.entries(process.env)
      .filter(([k, v]) => SECRET_ENV.test(k) && typeof v === 'string' && v.length >= 8)
      .map(([, v]) => v as string)
      .sort((a, b) => b.length - a.length);
  }
  return secrets;
}

/** Replace every known secret value (and api-key style query params) with a placeholder. */
export function redact(s: string): string {
  let out = s;
  for (const v of list()) if (out.includes(v)) out = out.split(v).join('[ukryty]');
  return out.replace(/([?&](?:api[-_]?key|token|key)=)[^&\s"']+/gi, '$1[ukryty]');
}

export function redactAny<T>(v: T): T {
  if (typeof v === 'string') return redact(v) as T;
  if (v && typeof v === 'object') {
    try {
      const s = JSON.stringify(v);
      const r = redact(s);
      return (r === s ? v : JSON.parse(r)) as T;
    } catch {
      return v;
    }
  }
  return v;
}

/** "…ab12" – enough to tell which key is set, never the key itself. */
export const maskKey = (k?: string) => (k ? `…${k.slice(-4)}` : null);
