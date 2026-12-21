// "Integracje API" report: configuration, live status, freshness, usage vs. free-plan limits and how each data
// source feeds the bot's decisions. No secret values are ever returned (keys only as "…abcd").
import { config } from '../core/config.js';
import { kvGet, kvSet } from '../core/db.js';
import { limiterFactor, sourceStatuses, usageFor } from '../core/http.js';
import { maskKey } from '../core/redact.js';
import type { SourceStatus } from '../core/types.js';
import { birdeyeUsage } from '../sources/birdeye.js';
import { PUMPPORTAL_TRADES_ENABLED, pumpPortal } from '../sources/pumpportal.js';
import { rpcCreditsToday } from '../sources/solanaRpc.js';
import { rugcheckKeyRejected } from '../sources/rugcheck.js';
import { rpcKeyIsRejected, rpcKeyRejectedUntil_ } from '../core/config.js';
import { xUsage } from '../sources/x.js';
import { runIntegrationTests, type IntegrationResult } from './integrations.js';
import { subscriptionCount, vapidSource, type VapidSource } from './push.js';

const VAPID_LABEL: Record<VapidSource, string> = {
  'env-keys': 'zmienne Render (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)',
  'env-secret': 'zmienna Render VAPID_SECRET',
  local: 'tymczasowy (brak VAPID_SECRET w Render – po redeployu trzeba ponownie włączyć powiadomienia)',
};

export type IntegrationState = 'ok' | 'degraded' | 'error' | 'idle' | 'off' | 'not_integrated';

export interface IntegrationReport {
  id: string;
  name: string;
  category: 'odkrywanie' | 'ceny' | 'bezpieczeństwo' | 'on-chain' | 'social/AI' | 'powiadomienia';
  state: IntegrationState;
  configured: boolean;
  key: { env: string; set: boolean; masked: string | null; required: boolean } | null;
  usedFor: string[]; // how the strategy uses it
  decisionImpact: 'wejście/wyjście' | 'filtr bezpieczeństwa' | 'scoring' | 'odkrywanie' | 'brak' | 'informacyjnie';
  freePlan: string;
  ourLimit: string;
  errorHandling: string;
  expectedEverySec: number | null; // how often fresh data is expected while running
  fresh: boolean | null;
  lastOk?: number;
  lastError?: string;
  lastErrorAt?: number;
  calls: number;
  errors: number;
  rateLimited: number;
  slowdown: number;
  requests: { today: number; last7d: number; month: number };
  quota?: { label: string; used: number; limit: number; period: string };
  extra?: Record<string, string | number | boolean>;
  lastTest?: IntegrationResult;
}

interface Def {
  id: string;
  name: string;
  sources: string[]; // registered status names
  category: IntegrationReport['category'];
  key?: { env: string; value: () => string; required: boolean };
  configured?: () => boolean;
  notIntegrated?: boolean;
  usedFor: string[];
  decisionImpact: IntegrationReport['decisionImpact'];
  freePlan: string;
  ourLimit: string;
  errorHandling: string;
  expectedEverySec: number | null;
  quota?: () => IntegrationReport['quota'];
  extra?: () => Record<string, string | number | boolean>;
  testId?: string;
}

const RETRY = 'Ponowienie 1×, przy 429 automatyczne zwolnienie (do 16×, Retry-After); błąd nie zatrzymuje bota – źródło jest pomijane w danym cyklu.';

const DEFS: Def[] = [
  {
    id: 'dexscreener', name: 'DexScreener', sources: ['dexscreener'], category: 'odkrywanie', testId: 'dexscreener',
    usedFor: ['Odkrywanie: nowe profile i boosty tokenów (wszystkie sieci)', 'Cena, płynność, wolumen, transakcje kupna/sprzedaży, wiek pary → scoring AI i filtry wejścia (min. płynność)', 'Monitoring otwartych pozycji (EVM), wyjście przy spadku płynności > 60%'],
    decisionImpact: 'wejście/wyjście', freePlan: 'Publiczne API bez klucza: 60 zapytań/min (profile, boosty), 300 zapytań/min (pary, tokeny).',
    ourLimit: 'Bazowo ~150 zapytań/min, zapytania o pary w paczkach po 30 tokenów.', errorHandling: RETRY, expectedEverySec: 120,
  },
  {
    id: 'pumpportal', name: 'PumpPortal (WebSocket)', sources: ['pumpportal'], category: 'odkrywanie', testId: 'pumpportal',
    usedFor: ['Najwcześniejsze wykrywanie nowych tokenów pump.fun (subscribeNewToken)', 'Migracje z bonding curve na DEX (subscribeMigration) → token trafia do analizy'],
    decisionImpact: 'odkrywanie', freePlan: 'Strumienie nowych tokenów i migracji darmowe. Strumienie transakcji wymagają klucza z kontem zasilonym 0,02 SOL – NIE używane.',
    ourLimit: 'Jedno połączenie WebSocket.', errorHandling: 'Watchdog: brak danych 90 s → ponowne połączenie; backoff 1 s → 60 s.', expectedEverySec: 120,
    extra: () => ({ połączony: pumpPortal.connected, noweTokeny: pumpPortal.stats.creates, migracje: pumpPortal.stats.migrations, ponownePołączenia: pumpPortal.stats.reconnects, strumienieTransakcji: PUMPPORTAL_TRADES_ENABLED ? 'włączone' : 'wyłączone (płatne)' }),
  },
  {
    id: 'pumpfun', name: 'pump.fun (nieoficjalne API)', sources: ['pumpfun'], category: 'odkrywanie',
    usedFor: ['Odkrywanie: tokeny „currently live” na pump.fun'], decisionImpact: 'odkrywanie',
    freePlan: 'Nieoficjalny endpoint frontendu, bez gwarancji dostępności.', ourLimit: '≤ 20 zapytań/min.', errorHandling: RETRY, expectedEverySec: 180,
  },
  {
    id: 'jupiter', name: 'Jupiter', sources: ['jupiter'], category: 'ceny', testId: 'jupiter',
    key: { env: 'JUPITER_API_KEY', value: () => config.jupiterApiKey, required: false },
    usedFor: ['Cena SOL i ceny tokenów Solany (monitoring pozycji, SL/TP)', 'Kwotowania swap/v1/quote do symulacji kupna i sprzedaży (price impact, poślizg, minimalna kwota)'],
    decisionImpact: 'wejście/wyjście', freePlan: 'Bez klucza ok. 0,5 zapytania/s; darmowy klucz: 1 zapytanie/s.',
    ourLimit: 'Z kluczem 1 zapytanie / 1,1 s, bez klucza 1 / 2,1 s.', errorHandling: `${RETRY} Odrzucony klucz → automatyczne przejście na dostęp publiczny.`, expectedEverySec: 90,
  },
  {
    id: 'helius', name: 'Solana RPC (Helius)', sources: ['solana-rpc'], category: 'on-chain', testId: 'helius',
    key: { env: 'HELIUS_API_KEY', value: () => config.heliusApiKey, required: false },
    usedFor: ['Mint/freeze authority i podaż tokena → filtr bezpieczeństwa', 'Największe konta (top 10 holderów) → koncentracja w scoringu', 'Historia transakcji wczesnych kupujących (snipery, bundlery, dev) i wykrywanie smart money'],
    decisionImpact: 'filtr bezpieczeństwa', freePlan: 'Plan Free: 10 zapytań/s, 1 000 000 kredytów/mies. (getSignaturesForAddress ≈ 10 kredytów).',
    ourLimit: 'Do 4 zapytań/s, dzienny budżet 30 000 kredytów (≈ 0,9 mln/mies.); analizy w tle wstrzymywane po przekroczeniu.',
    errorHandling: `${RETRY} 401/403 dla jednej metody → to wywołanie idzie przez publiczne RPC (klucz zostaje); klucz porzucany tylko, gdy nie działa też test getSlot.`, expectedEverySec: 300,
    extra: () => ({ endpoint: rpcKeyIsRejected() ? `publiczne RPC (klucz chwilowo odrzucony przez Helius, ponowna próba ${new Date(rpcKeyRejectedUntil_()).toISOString().slice(11, 16)} UTC)` : config.heliusApiKey ? 'Helius' : config.solanaRpcUrl ? 'własny RPC' : 'publiczne RPC' }),
    quota: () => {
      const c = rpcCreditsToday();
      return c.metered ? { label: 'kredyty Helius', used: c.used, limit: c.budget, period: 'dzień (UTC)' } : undefined;
    },
  },
  {
    id: 'birdeye', name: 'Birdeye', sources: ['birdeye'], category: 'odkrywanie', testId: 'birdeye',
    key: { env: 'BIRDEYE_API_KEY', value: () => config.birdeyeApiKey, required: true },
    usedFor: ['Odkrywanie: lista trending tokenów Solany (dodatkowe kandydaty do analizy)'], decisionImpact: 'odkrywanie',
    freePlan: 'Plan Standard (darmowy): 30 000 CU/mies.', ourLimit: 'Trending co 120 min (≈ 50 CU), stop przy 95% miesięcznego budżetu.',
    errorHandling: RETRY, expectedEverySec: 3 * 3600,
    quota: () => ({ label: 'CU Birdeye', ...(() => { const u = birdeyeUsage(); return { used: u.used, limit: u.budget }; })(), period: 'miesiąc' }),
  },
  {
    id: 'rugcheck', name: 'RugCheck', sources: ['rugcheck'], category: 'bezpieczeństwo', testId: 'rugcheck',
    key: { env: 'RUGCHECK_API_KEY', value: () => config.rugcheckApiKey, required: false },
    usedFor: ['Raport ryzyka Solany: flaga „rugged”, LP lock, top holderzy, sieci powiązanych portfeli (insiderzy)', 'Lista nowych tokenów (odkrywanie)'],
    decisionImpact: 'filtr bezpieczeństwa', freePlan: 'Publiczne raporty bez klucza; klucz (JWT) daje wyższe limity.', ourLimit: 'Z kluczem 1 zapytanie / 0,6 s, bez 1 / 1,2 s.',
    errorHandling: `${RETRY} Odrzucony klucz → publiczne raporty. Brak raportu = kontrola „unknown”, niższy wynik.`, expectedEverySec: 600,
    extra: () => ({ dostęp: config.rugcheckApiKey ? (rugcheckKeyRejected() ? 'publiczne raporty (klucz bez uprawnień)' : 'z kluczem') : 'publiczne raporty' }),
  },
  {
    id: 'goplus', name: 'GoPlus Security', sources: ['goplus'], category: 'bezpieczeństwo', testId: 'goplus',
    usedFor: ['EVM: honeypot, podatki kupna/sprzedaży, uprawnienia właściciela, proxy, blacklist', 'Solana: dodatkowe flagi bezpieczeństwa tokena'],
    decisionImpact: 'filtr bezpieczeństwa', freePlan: 'Darmowe bez klucza (limit nieopublikowany).', ourLimit: '≤ 28 zapytań/min.', errorHandling: RETRY, expectedEverySec: null,
  },
  {
    id: 'honeypot', name: 'honeypot.is', sources: ['honeypot'], category: 'bezpieczeństwo',
    usedFor: ['EVM: symulacja sprzedaży (czy da się sprzedać token)'], decisionImpact: 'filtr bezpieczeństwa',
    freePlan: 'Darmowe bez klucza.', ourLimit: '≤ 40 zapytań/min.', errorHandling: RETRY, expectedEverySec: null,
  },
  {
    id: 'x', name: 'X (Twitter)', sources: ['x'], category: 'social/AI', testId: 'x',
    key: { env: 'X_BEARER_TOKEN', value: () => config.xBearerToken, required: true },
    usedFor: ['Wzmianki o tokenie → korekta wyniku AI (±)'], decisionImpact: 'scoring',
    freePlan: 'Brak darmowego planu: opłata za każdy odczyt posta (pay-per-use).', ourLimit: `Domyślnie WYŁĄCZONE (X_ENABLED=1 włącza); budżet ${config.xMonthlyReadBudget} odczytów/mies.`,
    errorHandling: 'Błąd lub brak budżetu → analiza bez danych social.', expectedEverySec: null,
    quota: () => ({ label: 'odczyty X', ...(() => { const u = xUsage(); return { used: u.used, limit: u.budget }; })(), period: 'miesiąc' }),
    extra: () => ({ analizaWzmianek: config.xEnabled ? 'włączona' : 'wyłączona (płatne)' }),
  },
  {
    id: 'anthropic', name: 'Anthropic (uzasadnienia LLM)', sources: ['anthropic'], category: 'social/AI',
    key: { env: 'ANTHROPIC_API_KEY', value: () => config.anthropicApiKey, required: true },
    usedFor: ['Opcjonalne tekstowe uzasadnienie decyzji AI (scoring działa bez tego)'], decisionImpact: 'informacyjnie',
    freePlan: 'Płatne API – bez klucza wyłączone.', ourLimit: '1 zapytanie / 3 s, tylko dla kandydatów do kupna.', errorHandling: 'Błąd → uzasadnienie regułowe.', expectedEverySec: null,
  },
  {
    id: 'bubblemaps', name: 'Bubblemaps', sources: [], category: 'bezpieczeństwo', notIntegrated: true,
    usedFor: ['Tylko link do mapy powiązań portfeli przy każdym tokenie. Analizę powiązanych portfeli w decyzjach daje graf insiderów RugCheck.'],
    decisionImpact: 'informacyjnie', freePlan: 'API Bubblemaps wymaga klucza partnerskiego (płatne/na zaproszenie) – nie aktywowano.', ourLimit: '—',
    errorHandling: '—', expectedEverySec: null,
  },
  {
    id: 'sqd', name: 'SQD Portal', sources: [], category: 'on-chain', notIntegrated: true,
    usedFor: ['Nie jest używane przez bota. Darmowe publiczne dane historyczne (EVM, Solana) – kandydat do analizy holderów/transferów na EVM.'],
    decisionImpact: 'brak', freePlan: 'Publiczny portal bez klucza.', ourLimit: '—', errorHandling: '—', expectedEverySec: null,
  },
  {
    id: 'web-push', name: 'Powiadomienia PWA (Web Push)', sources: ['web-push'], category: 'powiadomienia', testId: 'web-push',
    usedFor: ['Powiadomienia o transakcjach, ostrzeżeniach i stanie bota na iPhonie'], decisionImpact: 'brak',
    freePlan: 'Darmowe (Apple Push przez standard Web Push).', ourLimit: '—', errorHandling: 'Wygasła subskrypcja jest usuwana.', expectedEverySec: null,
    extra: () => ({ urządzenia: subscriptionCount(), 'klucz VAPID': VAPID_LABEL[vapidSource()] }),
  },
  {
    id: 'telegram', name: 'Telegram (opcjonalnie)', sources: ['telegram'], category: 'powiadomienia', testId: 'telegram',
    key: { env: 'TELEGRAM_BOT_TOKEN', value: () => config.telegramBotToken, required: true },
    usedFor: ['Alternatywny kanał alertów i komend'], decisionImpact: 'brak', freePlan: 'Darmowe.', ourLimit: '—', errorHandling: RETRY, expectedEverySec: null,
  },
];

function merge(sts: SourceStatus[]): Partial<SourceStatus> & { calls: number; errors: number; rateLimited: number } {
  const lastOk = Math.max(0, ...sts.map((s) => s.lastOk ?? 0)) || undefined;
  const errSt = sts.filter((s) => s.lastErrorAt).sort((a, b) => (b.lastErrorAt ?? 0) - (a.lastErrorAt ?? 0))[0];
  return {
    enabled: sts.some((s) => s.enabled),
    ok: sts.every((s) => s.ok),
    lastOk,
    lastError: errSt?.lastError,
    lastErrorAt: errSt?.lastErrorAt,
    calls: sts.reduce((a, s) => a + s.calls, 0),
    errors: sts.reduce((a, s) => a + s.errors, 0),
    rateLimited: sts.reduce((a, s) => a + (s.rateLimited ?? 0), 0),
  };
}

export function integrationReport(): IntegrationReport[] {
  const all = new Map(sourceStatuses().map((s) => [s.name, s]));
  const tests = kvGet<{ at: number; results: IntegrationResult[] } | null>('integrations:lastTest', null);
  const now = Date.now();
  return DEFS.map((d) => {
    const sts = d.sources.map((n) => all.get(n)).filter(Boolean) as SourceStatus[];
    const m = merge(sts);
    const keySet = d.key ? !!d.key.value() : false;
    const configured = d.notIntegrated ? false : d.configured ? d.configured() : d.key?.required ? keySet : sts.length ? !!m.enabled : true;
    const slowdown = Math.max(1, ...d.sources.map((n) => limiterFactor(n)));
    const fresh = d.expectedEverySec && m.lastOk ? now - m.lastOk < d.expectedEverySec * 1000 * 2 : d.expectedEverySec ? false : null;
    let state: IntegrationState;
    if (d.notIntegrated) state = 'not_integrated';
    else if (!configured) state = 'off';
    else if (!m.calls) state = 'idle';
    else if (!m.ok && (!m.lastOk || now - m.lastOk > 15 * 60_000)) state = 'error';
    else if (!m.ok || slowdown > 1.5 || (m.lastErrorAt && now - m.lastErrorAt < 10 * 60_000)) state = 'degraded';
    else state = 'ok';
    const requests = d.sources.reduce(
      (a, n) => {
        const u = usageFor(n);
        return { today: a.today + u.today, last7d: a.last7d + u.last7d, month: a.month + u.month };
      },
      { today: 0, last7d: 0, month: 0 },
    );
    return {
      id: d.id,
      name: d.name,
      category: d.category,
      state,
      configured,
      key: d.key ? { env: d.key.env, set: keySet, masked: maskKey(d.key.value()), required: d.key.required } : null,
      usedFor: d.usedFor,
      decisionImpact: d.decisionImpact,
      freePlan: d.freePlan,
      ourLimit: d.ourLimit,
      errorHandling: d.errorHandling,
      expectedEverySec: d.expectedEverySec,
      fresh,
      lastOk: m.lastOk,
      lastError: m.lastError,
      lastErrorAt: m.lastErrorAt,
      calls: m.calls,
      errors: m.errors,
      rateLimited: m.rateLimited,
      slowdown: Math.round(slowdown * 10) / 10,
      requests,
      quota: d.quota?.(),
      extra: d.extra?.(),
      lastTest: d.testId ? tests?.results.find((r) => r.id === d.testId) : undefined,
    };
  });
}

export const lastIntegrationTestAt = () => kvGet<{ at: number } | null>('integrations:lastTest', null)?.at ?? null;

/** Run the live self-test and keep the result (included in the state backup, so it can be audited remotely). */
export async function runAndStoreIntegrationTests(): Promise<IntegrationResult[]> {
  const results = await runIntegrationTests();
  kvSet('integrations:lastTest', { at: Date.now(), results });
  return results;
}
