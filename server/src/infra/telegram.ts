import { fetch } from 'undici';
import { config } from '../core/config.js';
import { dispatcher, markSource, registerSource } from '../core/http.js';
import { log } from '../core/log.js';
import { sleep } from '../core/util.js';
import type { Notification } from '../core/types.js';

// Telegram Bot API: https://core.telegram.org/bots/api  (create bot with @BotFather)
registerSource('telegram', 0, !!config.telegramBotToken, config.telegramBotToken ? undefined : 'brak TELEGRAM_BOT_TOKEN');

export type CommandHandler = (cmd: string, args: string[]) => Promise<string>;

const api = (method: string) => `https://api.telegram.org/bot${config.telegramBotToken}/${method}`;
const ICON: Record<Notification['level'], string> = { info: 'ℹ️', success: '✅', warn: '⚠️', error: '🛑' };

async function call(method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<any> {
  const res = await fetch(api(method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    dispatcher,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j: any = await res.json();
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`);
  return j.result;
}

export const telegramEnabled = () => !!(config.telegramBotToken && config.telegramChatId);

const queue: string[] = [];
let sending = false;
export function sendTelegram(text: string) {
  if (!telegramEnabled()) return;
  queue.push(text.slice(0, 4000));
  if (!sending) void drain();
}
async function drain() {
  sending = true;
  while (queue.length) {
    const text = queue.shift()!;
    try {
      await call('sendMessage', { chat_id: config.telegramChatId, text, disable_web_page_preview: true });
      markSource('telegram', true);
    } catch (e) {
      markSource('telegram', false, (e as Error).message);
    }
    await sleep(1100); // stay well under Telegram's per-chat limits
  }
  sending = false;
}

export function notificationToTelegram(n: Notification) {
  sendTelegram(`${ICON[n.level]} ${n.title}\n${n.message}`);
}

/** Long-poll commands from the configured chat only. */
export async function startTelegramCommands(handler: CommandHandler) {
  if (!config.telegramBotToken) return;
  let offset = 0;
  log.info('telegram: command polling started');
  for (;;) {
    try {
      const updates: any[] = await call('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] }, 60_000);
      markSource('telegram', true);
      for (const u of updates) {
        offset = u.update_id + 1;
        const msg = u.message;
        if (!msg?.text) continue;
        const chatId = String(msg.chat.id);
        if (!config.telegramChatId) {
          await call('sendMessage', { chat_id: chatId, text: `Twoje TELEGRAM_CHAT_ID: ${chatId}\nWpisz je do pliku .env i zrestartuj bota.` });
          continue;
        }
        if (chatId !== config.telegramChatId) continue; // ignore strangers
        const [cmd, ...args] = msg.text.trim().split(/\s+/);
        const reply = await handler(cmd.replace(/@.*/, '').toLowerCase(), args).catch((e) => `Błąd: ${e.message}`);
        sendTelegram(reply);
      }
    } catch (e) {
      markSource('telegram', false, (e as Error).message);
      await sleep(5000);
    }
  }
}
