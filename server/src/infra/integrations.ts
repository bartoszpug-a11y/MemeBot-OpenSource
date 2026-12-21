// On-demand integration self-test. Runs on the server with the keys from .env, so keys never leave the server.
// Every check is free or the cheapest possible call; paid APIs (X) use an endpoint that reads no posts.
import { config, rpcUrl } from '../core/config.js';
import { getJson } from '../core/http.js';
import * as birdeye from '../sources/birdeye.js';
import * as dexscreener from '../sources/dexscreener.js';
import * as goplus from '../sources/goplus.js';
import * as jupiter from '../sources/jupiter.js';
import { pumpPortal } from '../sources/pumpportal.js';
import * as rugcheck from '../sources/rugcheck.js';
import * as x from '../sources/x.js';
import { subscriptionCount, vapidPublicKey } from './push.js';
import { telegramEnabled } from './telegram.js';

export interface IntegrationResult {
  id: string;
  name: string;
  keyed: boolean; // uses an API key
  configured: boolean;
  ok: boolean | null; // null = skipped
  ms?: number;
  detail: string;
  cost: string;
}

type Check = { id: string; name: string; keyed: boolean; configured: () => boolean; cost: string; run: () => Promise<string> };

const SOL = jupiter.SOL_MINT;
const masked = (k: string) => (k ? `klucz …${k.slice(-4)}` : 'bez klucza');

const CHECKS: Check[] = [
  {
    id: 'dexscreener', name: 'DexScreener (publiczne API)', keyed: false, configured: () => true, cost: 'darmowe',
    run: async () => {
      const b = await dexscreener.topBoosts();
      return `${b.length} boostowanych tokenów`;
    },
  },
  {
    id: 'pumpportal', name: 'PumpPortal (darmowe strumienie: nowe tokeny, migracje)', keyed: false, configured: () => true, cost: 'darmowe',
    run: async () => {
      if (!pumpPortal.connected) throw new Error('WebSocket niepołączony (sprawdź ponownie za chwilę)');
      return 'WebSocket połączony, subskrypcje subscribeNewToken + subscribeMigration';
    },
  },
  {
    id: 'jupiter', name: 'Jupiter (ceny i kwotowania)', keyed: true, configured: () => true, cost: 'darmowe',
    run: async () => {
      const p = await jupiter.prices([SOL]);
      return `SOL = $${p[SOL]?.usdPrice?.toFixed(2)} (${masked(config.jupiterApiKey)})`;
    },
  },
  {
    id: 'helius', name: 'Helius RPC (Solana)', keyed: true, configured: () => !!(config.heliusApiKey || config.solanaRpcUrl), cost: 'darmowe (plan Free)',
    run: async () => {
      const r = await getJson<{ result?: unknown; error?: { message: string } }>('solana-rpc', rpcUrl(), { body: { jsonrpc: '2.0', id: 1, method: 'getSlot' }, retries: 0 });
      if (r.error) throw new Error(r.error.message);
      return `slot ${r.result} (${config.heliusApiKey ? masked(config.heliusApiKey) : 'własny SOLANA_RPC_URL'})`;
    },
  },
  {
    id: 'birdeye', name: 'Birdeye (trending)', keyed: true, configured: () => !!config.birdeyeApiKey, cost: '≈10 CU z 30 000 CU/mies. (plan Standard)',
    run: async () => {
      const v = await birdeye.verifyKey();
      const u = birdeye.birdeyeUsage();
      return `SOL = $${v.toFixed(2)}, zużycie ${u.used}/${u.budget} CU w tym miesiącu (${masked(config.birdeyeApiKey)})`;
    },
  },
  {
    id: 'rugcheck', name: 'RugCheck (raporty bezpieczeństwa)', keyed: true, configured: () => true, cost: 'darmowe',
    run: async () => {
      const r = await rugcheck.newTokens();
      let auth = 'bez klucza (publiczne raporty działają)';
      if (config.rugcheckApiKey) {
        try {
          await rugcheck.verifyKey();
          auth = `klucz zaakceptowany (${masked(config.rugcheckApiKey)})`;
        } catch (e) {
          const msg = (e as Error).message;
          if (!/HTTP 40[13]/.test(msg)) throw e;
          auth = /paid/i.test(msg)
            ? `${masked(config.rugcheckApiKey)} nie daje dostępu do funkcji płatnych (RugCheck: „requires a paid plan”); bot używa publicznych raportów – działa`
            : `${masked(config.rugcheckApiKey)} odrzucony (401) – bot używa publicznych raportów – działa`;
        }
      }
      return `${r.length} nowych tokenów; ${auth}`;
    },
  },
  {
    id: 'goplus', name: 'GoPlus (bezpieczeństwo EVM i Solana)', keyed: false, configured: () => true, cost: 'darmowe',
    run: async () => {
      const r = await goplus.solanaSecurity(SOL);
      return r ? 'odpowiedź OK' : 'pusta odpowiedź';
    },
  },
  {
    id: 'x', name: 'X / Twitter (wzmianki o tokenach)', keyed: true, configured: () => !!config.xBearerToken, cost: 'test: endpoint użycia, bez odczytu postów',
    run: async () => {
      await x.verifyKey();
      const u = x.xUsage();
      return `token przyjęty. Analiza wzmianek: ${u.enabled ? `WŁĄCZONA, limit ${u.budget} odczytów/mies., zużyto ${u.used}` : 'WYŁĄCZONA (X_ENABLED=0), bo X pobiera opłatę za każdy odczyt'}`;
    },
  },
  {
    id: 'web-push', name: 'Powiadomienia PWA (Web Push)', keyed: false, configured: () => true, cost: 'darmowe',
    run: async () => {
      vapidPublicKey();
      const n = subscriptionCount();
      return n ? `${n} zarejestrowanych urządzeń` : 'gotowe; włącz powiadomienia w aplikacji na iPhonie';
    },
  },
  {
    id: 'telegram', name: 'Telegram (opcjonalnie)', keyed: true, configured: () => telegramEnabled(), cost: 'darmowe',
    run: async () => 'skonfigurowany',
  },
];

export async function runIntegrationTests(only?: string): Promise<IntegrationResult[]> {
  const list = only ? CHECKS.filter((c) => c.id === only) : CHECKS;
  return Promise.all(
    list.map(async (c): Promise<IntegrationResult> => {
      const base = { id: c.id, name: c.name, keyed: c.keyed, configured: c.configured(), cost: c.cost };
      if (!base.configured) return { ...base, ok: null, detail: 'nie skonfigurowano (brak klucza w .env)' };
      const t0 = Date.now();
      try {
        const detail = await c.run();
        return { ...base, ok: true, ms: Date.now() - t0, detail };
      } catch (e) {
        const msg = (e as Error).message ?? String(e);
        const hint = /401|403|unauthor/i.test(msg) ? ' — klucz odrzucony, sprawdź wartość w .env' : '';
        return { ...base, ok: false, ms: Date.now() - t0, detail: msg.slice(0, 200) + hint };
      }
    }),
  );
}
