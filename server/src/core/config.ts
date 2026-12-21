import 'dotenv/config';
import path from 'node:path';

const env = process.env;
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: num(env.PORT, 8080),
  host: env.HOST ?? '127.0.0.1', // loopback by default; Docker sets HOST=0.0.0.0 and publishes the port on 127.0.0.1 only
  dataDir: path.resolve(env.DATA_DIR ?? './data'),
  dashboardPassword: env.DASHBOARD_PASSWORD ?? '',
  startingCapital: num(env.STARTING_CAPITAL_USD, 200),
  // Optional API keys (all free tiers). Missing key => integration disabled or public fallback.
  heliusApiKey: env.HELIUS_API_KEY ?? '',
  birdeyeApiKey: env.BIRDEYE_API_KEY ?? '',
  jupiterApiKey: env.JUPITER_API_KEY ?? '',
  solanaRpcUrl: env.SOLANA_RPC_URL ?? '',
  rugcheckApiKey: env.RUGCHECK_API_KEY ?? '',
  // X (Twitter) API is pay-per-use (no free reads). Off unless X_ENABLED=1, and hard-capped per month.
  xBearerToken: env.X_BEARER_TOKEN ?? '',
  xEnabled: env.X_ENABLED === '1',
  xMonthlyReadBudget: num(env.X_MONTHLY_READ_BUDGET, 200),
  // Birdeye free Standard plan = 30,000 compute units / month.
  birdeyeMonthlyCu: num(env.BIRDEYE_MONTHLY_CU, 30000),
  birdeyeTrendingEveryMin: num(env.BIRDEYE_TRENDING_EVERY_MIN, 120),
  // Web Push (PWA notifications). Auto-generated and stored in the DB when not set.
  vapidPublicKey: env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: env.VAPID_PRIVATE_KEY ?? '',
  vapidSecret: env.VAPID_SECRET ?? '', // any long random phrase; the VAPID key pair is derived from it
  vapidSubject: env.VAPID_SUBJECT ?? 'mailto:memebot@example.invalid',
  // Tailscale-only mode: the public port serves only /api/health; the app listens on 127.0.0.1:INTERNAL_PORT.
  tailnetOnly: env.TAILNET_ONLY === '1',
  internalPort: num(env.INTERNAL_PORT, 8081),
  anthropicApiKey: env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5',
  telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? '',
  telegramChatId: env.TELEGRAM_CHAT_ID ?? '',
  // Safety: this build never signs transactions. Kept explicit for clarity.
  tradingMode: 'paper' as const,
  scanIntervalSec: num(env.SCAN_INTERVAL_SEC, 30),
  priceIntervalSec: num(env.PRICE_INTERVAL_SEC, 6),
  disableNetwork: env.DISABLE_NETWORK === '1', // tests
  version: '1.0.0',
};

// Helius occasionally answers 401 to a valid key (seen live: getSlot 401, the same call OK two minutes later),
// so a rejection is temporary: the key is tried again after RPC_KEY_RETRY_MIN (default 10 min).
let rpcKeyRejectedUntil = 0;
const RPC_KEY_RETRY_MS = Number(env.RPC_KEY_RETRY_MIN ?? 10) * 60_000;
/** Called only after an auth probe (getSlot) with the key also fails twice: use the public endpoint for a while. */
export function rejectRpcKey() {
  rpcKeyRejectedUntil = Date.now() + RPC_KEY_RETRY_MS;
}
export const rpcKeyIsRejected = () => Date.now() < rpcKeyRejectedUntil;
export const rpcKeyRejectedUntil_ = () => (rpcKeyIsRejected() ? rpcKeyRejectedUntil : 0);
export const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
export function rpcUrl(): string {
  if (rpcKeyIsRejected()) return 'https://api.mainnet-beta.solana.com';
  if (config.solanaRpcUrl) return config.solanaRpcUrl;
  if (config.heliusApiKey) return `https://mainnet.helius-rpc.com/?api-key=${config.heliusApiKey}`;
  return 'https://api.mainnet-beta.solana.com';
}
