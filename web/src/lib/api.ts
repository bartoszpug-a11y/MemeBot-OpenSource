import type {
  BotStatus,
  Chain,
  EquityPoint,
  Insights,
  NarrativeRow,
  Notification,
  PortfolioSummary,
  TestArchiveSummary,
  TestSession,
  Position,
  SecurityReport,
  Settings,
  SmartActivity,
  StrategyInfo,
  TokenDetail,
  TokenRow,
  TrackedWallet,
  Trade,
  AiAnalysis,
  IntegrationReport,
  IntegrationResult,
  PriceTick,
  PushSubscriptionJson,
} from '../types';

const TOKEN_KEY = 'memebot.token';

export const getToken = (): string | null => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
export const setToken = (t: string | null) => {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode */
  }
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler = () => {};
export const setUnauthorizedHandler = (fn: UnauthorizedHandler) => {
  onUnauthorized = fn;
};

type Query = Record<string, string | number | boolean | undefined | null>;

function qs(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(method: string, path: string, body?: unknown, q?: Query): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs(q)}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Brak połączenia z serwerem bota');
  }
  if (res.status === 401 && path !== '/login') {
    onUnauthorized();
    throw new ApiError(401, 'Wymagane logowanie');
  }
  if (!res.ok) {
    let msg = `Błąd ${res.status}`;
    try {
      const j: unknown = await res.json();
      if (j && typeof j === 'object') {
        const o = j as { error?: unknown; message?: unknown };
        if (typeof o.message === 'string') msg = o.message;
        else if (typeof o.error === 'string') msg = o.error;
      }
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const get = <T>(path: string, q?: Query) => request<T>('GET', path, undefined, q);
const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {});
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body);
const del = <T>(path: string) => request<T>('DELETE', path);

export type EquityRange = '1h' | '24h' | '7d' | 'all';
export type TokenView = 'live' | 'trending' | 'watch';

export interface ScanResult {
  token: TokenRow | null;
  security: SecurityReport | null;
  analysis: AiAnalysis | null;
}

export const api = {
  auth: () => get<{ required: boolean; ok: boolean }>('/auth'),
  login: (password: string) => request<{ token: string }>('POST', '/login', { password }),
  health: () => get<{ ok: true; uptimeSec: number }>('/health'),

  status: () => get<BotStatus>('/status'),
  portfolio: (strategy?: string) => get<PortfolioSummary>('/portfolio', { strategy }),
  positions: (status: 'open' | 'closed', opts: { strategy?: string; limit?: number } = {}) =>
    get<Position[]>('/positions', { status, ...opts }),
  trades: (opts: { strategy?: string; limit?: number } = {}) => get<Trade[]>('/trades', opts),
  equity: (range: EquityRange, strategy?: string) => get<EquityPoint[]>('/equity', { range, strategy }),
  tokens: (view: TokenView, opts: { limit?: number; chain?: Chain } = {}) => get<TokenRow[]>('/tokens', { view, ...opts }),
  token: (chain: Chain, address: string) =>
    get<TokenDetail>(`/tokens/${encodeURIComponent(chain)}/${encodeURIComponent(address)}`),
  narratives: () => get<NarrativeRow[]>('/narratives'),
  smartMoney: () => get<{ wallets: TrackedWallet[]; activity: SmartActivity[] }>('/smart-money'),
  strategies: () => get<StrategyInfo[]>('/strategies'),
  insights: () => get<Insights>('/insights'),
  settings: () => get<Settings>('/settings'),
  notifications: (limit = 50) => get<Notification[]>('/notifications', { limit }),

  start: () => post<BotStatus>('/bot/start'),
  pause: () => post<BotStatus>('/bot/pause'),
  stop: () => post<{ closed: number }>('/bot/stop'),
  reset: (capital?: number) => post<PortfolioSummary>('/bot/reset', capital ? { capital } : {}),
  tests: () => get<{ current: TestSession; archives: TestArchiveSummary[] }>('/tests'),
  newTest: (capital: number) =>
    post<{ session: TestSession; archived: TestArchiveSummary | null; backedUp: boolean; portfolio: PortfolioSummary }>('/tests/new', { capital, confirm: true }),
  closePosition: (id: string) => post<{ ok: true }>(`/positions/${encodeURIComponent(id)}/close`),
  saveSettings: (s: Partial<Settings>) => put<Settings>('/settings', s),
  setPrimary: (id: string) => post<Settings>('/strategies/primary', { id }),
  scan: (chain: Chain, address: string) => post<ScanResult>('/security/scan', { chain, address }),
  addWallet: (address: string, label?: string) => post<TrackedWallet>('/smart-money/wallets', { address, label }),
  removeWallet: (address: string) => del<{ ok: true }>(`/smart-money/wallets/${encodeURIComponent(address)}`),
  markRead: () => post<{ ok: true }>('/notifications/read'),

  ticks: (chain: Chain, address: string, hours = 24) =>
    get<PriceTick[]>(`/tokens/${encodeURIComponent(chain)}/${encodeURIComponent(address)}/ticks`, { hours }),
  integrations: () => get<{ at: number; lastTestAt: number | null; integrations: IntegrationReport[] }>('/integrations'),
  testIntegrations: (only?: string) => post<IntegrationResult[]>('/integrations/test', only ? { only } : {}),
  pushKey: () => get<{ publicKey: string; subscriptions: number }>('/push/key'),
  pushSubscribe: (sub: PushSubscriptionJson) => post<{ ok: boolean; subscriptions: number }>('/push/subscribe', sub),
  pushUnsubscribe: (endpoint: string) => post<{ ok: boolean }>('/push/unsubscribe', { endpoint }),
  pushTest: () => post<{ sent: number; failed: number }>('/push/test'),
};

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
