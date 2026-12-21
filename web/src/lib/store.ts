import { create } from 'zustand';
import type {
  BotStatus,
  EquityPoint,
  Notification,
  PortfolioSummary,
  Position,
  SmartActivity,
  TokenRow,
  Trade,
  WsMessage,
} from '../types';
import { tokenKey } from './format';

export type AuthState = 'checking' | 'login' | 'ok';
export type ConnState = 'connecting' | 'open' | 'closed';

export interface Toast {
  id: number;
  level: Notification['level'];
  title: string;
  message?: string;
}

const MAX_TOKENS = 600;
const MAX_TRADES = 300;
const MAX_NOTIF = 200;
const MAX_SMART = 300;
const MAX_EQUITY = 5000;

interface State {
  auth: AuthState;
  authRequired: boolean;
  conn: ConnState;
  lastMsgAt: number;

  status: BotStatus | null;
  portfolio: PortfolioSummary | null;
  primary: string | null;

  tokens: Record<string, TokenRow>;
  tokensLoaded: boolean;
  openPositions: Position[];
  openLoaded: boolean;
  trades: Trade[];
  tradesLoaded: boolean;
  notifications: Notification[];
  notifLoaded: boolean;
  smart: SmartActivity[];
  equity: EquityPoint[];
  equityLoaded: boolean;
  /** increments whenever a position is closed — lets pages refetch */
  closedTick: number;

  toasts: Toast[];

  setAuth: (a: AuthState, required?: boolean) => void;
  setConn: (c: ConnState) => void;
  setStatus: (s: BotStatus) => void;
  setPortfolio: (p: PortfolioSummary) => void;
  setTokens: (rows: TokenRow[]) => void;
  upsertToken: (t: TokenRow) => void;
  setOpenPositions: (p: Position[]) => void;
  setTrades: (t: Trade[]) => void;
  setNotifications: (n: Notification[]) => void;
  markAllRead: () => void;
  setSmart: (a: SmartActivity[]) => void;
  setEquity: (e: EquityPoint[]) => void;
  applyWs: (m: WsMessage) => void;
  toast: (t: Omit<Toast, 'id'>) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;

const isPrimary = (primary: string | null, strategy: string) => primary === null || primary === strategy;

export const useStore = create<State>()((set, get) => ({
  auth: 'checking',
  authRequired: false,
  conn: 'connecting',
  lastMsgAt: 0,

  status: null,
  portfolio: null,
  primary: null,

  tokens: {},
  tokensLoaded: false,
  openPositions: [],
  openLoaded: false,
  trades: [],
  tradesLoaded: false,
  notifications: [],
  notifLoaded: false,
  smart: [],
  equity: [],
  equityLoaded: false,
  closedTick: 0,

  toasts: [],

  setAuth: (auth, required) => set((s) => ({ auth, authRequired: required ?? s.authRequired })),
  setConn: (conn) => set({ conn }),
  setStatus: (status) => set({ status }),
  setPortfolio: (portfolio) => set({ portfolio, primary: portfolio.strategy }),

  setTokens: (rows) =>
    set((s) => {
      const tokens = { ...s.tokens };
      for (const r of rows) tokens[tokenKey(r)] = r;
      return { tokens: prune(tokens), tokensLoaded: true };
    }),
  upsertToken: (t) =>
    set((s) => {
      const tokens = { ...s.tokens, [tokenKey(t)]: t };
      return { tokens: prune(tokens) };
    }),

  setOpenPositions: (openPositions) =>
    set((s) => ({
      openPositions: openPositions.filter((p) => p.status === 'open' && isPrimary(s.primary, p.strategy)),
      openLoaded: true,
    })),
  setTrades: (trades) => set({ trades: trades.slice(0, MAX_TRADES), tradesLoaded: true }),
  setNotifications: (notifications) => set({ notifications, notifLoaded: true }),
  markAllRead: () => set((s) => ({ notifications: s.notifications.map((n) => (n.read ? n : { ...n, read: true })) })),
  setSmart: (smart) => set({ smart: smart.slice(0, MAX_SMART) }),
  setEquity: (equity) => set({ equity, equityLoaded: true }),

  applyWs: (m) => {
    const s = get();
    const now = Date.now();
    switch (m.type) {
      case 'status':
        set({ status: m.data, lastMsgAt: now });
        break;
      case 'portfolio':
        // Portfolio pushes are for the primary strategy; accept if we don't know primary yet or it matches.
        if (s.primary === null || m.data.strategy === s.primary) set({ portfolio: m.data, primary: m.data.strategy, lastMsgAt: now });
        break;
      case 'token':
        s.upsertToken(m.data);
        break;
      case 'position': {
        const p = m.data;
        if (!isPrimary(s.primary, p.strategy)) break;
        const idx = s.openPositions.findIndex((x) => x.id === p.id);
        if (p.status === 'closed') {
          if (idx >= 0) set({ openPositions: s.openPositions.filter((x) => x.id !== p.id), closedTick: s.closedTick + 1 });
          else set({ closedTick: s.closedTick + 1 });
        } else if (idx >= 0) {
          const next = s.openPositions.slice();
          next[idx] = p;
          set({ openPositions: next });
        } else {
          set({ openPositions: [p, ...s.openPositions] });
        }
        break;
      }
      case 'trade':
        if (!isPrimary(s.primary, m.data.strategy)) break;
        if (s.trades.some((t) => t.id === m.data.id)) break;
        set({ trades: [m.data, ...s.trades].slice(0, MAX_TRADES) });
        break;
      case 'notification':
        if (s.notifications.some((n) => n.id === m.data.id)) break;
        set({ notifications: [m.data, ...s.notifications].slice(0, MAX_NOTIF) });
        s.toast({ level: m.data.level, title: m.data.title, message: m.data.message });
        break;
      case 'smart':
        set({ smart: [m.data, ...s.smart].slice(0, MAX_SMART) });
        break;
      case 'equity': {
        const last = s.equity[s.equity.length - 1];
        if (last && last.t >= m.data.t) break;
        set({ equity: [...s.equity, m.data].slice(-MAX_EQUITY) });
        break;
      }
    }
  },

  toast: (t) => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-4) }));
    window.setTimeout(() => get().dismissToast(id), t.level === 'error' ? 8000 : 5000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

function prune(tokens: Record<string, TokenRow>): Record<string, TokenRow> {
  const keys = Object.keys(tokens);
  if (keys.length <= MAX_TOKENS) return tokens;
  const keep = keys
    .map((k) => tokens[k])
    .sort((a, b) => keepWeight(b) - keepWeight(a))
    .slice(0, MAX_TOKENS);
  const out: Record<string, TokenRow> = {};
  for (const t of keep) out[tokenKey(t)] = t;
  return out;
}

// Keep held/watched tokens and the newest ones.
function keepWeight(t: TokenRow): number {
  const bonus = t.status === 'bought' ? 1e15 : t.status === 'watch' ? 1e14 : 0;
  return bonus + t.firstSeen;
}

export const toast = (t: Omit<Toast, 'id'>) => useStore.getState().toast(t);
