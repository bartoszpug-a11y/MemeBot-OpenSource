import type { WsMessage } from '../types';
import { getToken } from './api';
import { useStore } from './store';

const WS_TYPES = new Set(['status', 'portfolio', 'token', 'position', 'trade', 'notification', 'smart', 'equity']);

function isWsMessage(v: unknown): v is WsMessage {
  return !!v && typeof v === 'object' && WS_TYPES.has((v as { type?: unknown }).type as string) && 'data' in v;
}

type Listener = () => void;

/** WebSocket client with exponential-backoff auto-reconnect. */
class BotSocket {
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: number | undefined;
  private stopped = true;
  private reconnectListeners = new Set<Listener>();

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
  }

  stop() {
    this.stopped = true;
    window.clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.ws?.close();
    this.ws = null;
  }

  /** Called after a reconnect so pages can refetch what they missed. */
  onReconnect(fn: Listener) {
    this.reconnectListeners.add(fn);
    return () => {
      this.reconnectListeners.delete(fn);
    };
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible' && !this.stopped && (!this.ws || this.ws.readyState > 1)) {
      window.clearTimeout(this.timer);
      this.retry = 0;
      this.connect();
    }
  };

  private connect() {
    const store = useStore.getState();
    store.setConn('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const token = getToken() ?? '';
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    } catch {
      this.schedule();
      return;
    }
    this.ws = ws;
    const wasRetry = this.retry > 0;
    ws.onopen = () => {
      this.retry = 0;
      useStore.getState().setConn('open');
      if (wasRetry) this.reconnectListeners.forEach((fn) => fn());
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg: unknown = JSON.parse(ev.data);
        if (isWsMessage(msg)) useStore.getState().applyWs(msg);
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      useStore.getState().setConn('closed');
      this.schedule();
    };
    ws.onerror = () => {
      ws.close();
    };
  }

  private schedule() {
    if (this.stopped) return;
    const delay = Math.min(15000, 1000 * 2 ** this.retry) + Math.random() * 400;
    this.retry++;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.connect(), delay);
  }
}

export const socket = new BotSocket();
