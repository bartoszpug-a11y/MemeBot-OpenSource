// Shared domain types. The dashboard (web/src/types.ts) mirrors these.

export type Chain = 'solana' | 'base' | 'ethereum' | 'bsc';
export const CHAINS: Chain[] = ['solana', 'base', 'ethereum', 'bsc'];

export type TokenStatus = 'new' | 'analyzing' | 'rejected' | 'watch' | 'bought';

export interface TokenRow {
  chain: Chain;
  address: string;
  symbol: string;
  name: string;
  imageUrl?: string;
  sources: string[]; // e.g. pumpportal, dexscreener-boost, dexscreener-profile, pumpfun-live, rugcheck-new
  firstSeen: number; // ms
  pairCreatedAt?: number; // ms
  pairAddress?: string;
  dexId?: string;
  priceUsd?: number;
  marketCap?: number;
  liquidityUsd?: number;
  volume5m?: number;
  volume1h?: number;
  volume24h?: number;
  priceChange5m?: number;
  priceChange1h?: number;
  priceChange24h?: number;
  buys5m?: number;
  sells5m?: number;
  buys1h?: number;
  sells1h?: number;
  boosts?: number;
  twitter?: string;
  website?: string;
  telegram?: string;
  description?: string;
  pairUrl?: string;
  creator?: string;
  onBondingCurve?: boolean; // pump.fun curve not yet migrated
  securityScore: number | null;
  aiScore: number | null;
  status: TokenStatus;
  rejectReason?: string;
  smartMoneyBuys: number;
  updatedAt: number;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'unknown';

export interface SecurityCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  penalty: number; // points subtracted from 100
}

export interface HolderInfo {
  address: string;
  owner?: string;
  pct: number;
  insider?: boolean;
  label?: string;
}

export interface SecurityReport {
  chain: Chain;
  address: string;
  score: number; // 0..100 (100 = safest)
  verdict: 'safe' | 'caution' | 'danger';
  hardFail: boolean; // honeypot / mint authority / rugged => never buy
  checks: SecurityCheck[];
  topHolders: HolderInfo[];
  top10Pct: number | null;
  insiderNetworks: { id: string; size: number; type: string; pctSupply: number }[];
  snipers: { count: number; pctSupply: number } | null;
  bundle: { wallets: number; pctSupply: number } | null;
  dev: {
    address?: string;
    balancePct?: number;
    sold?: boolean;
    otherTokens?: number;
    initialBuyPct?: number;
  };
  liquidity: { usd?: number; lpLockedPct?: number };
  mintAuthority: string | null | undefined;
  freezeAuthority: string | null | undefined;
  honeypot?: boolean;
  buyTax?: number;
  sellTax?: number;
  rugcheckScore?: number;
  sources: string[];
  bubblemapsUrl: string;
  checkedAt: number;
}

export interface AiAnalysis {
  chain: Chain;
  address: string;
  score: number; // 0..100 opportunity score
  confidence: number; // 0..1
  decision: 'buy' | 'watch' | 'skip';
  sizeUsd: number; // proposed position size (0 when not buying)
  reasons: string[]; // why buy / positives
  risks: string[]; // negatives
  factors: { name: string; value: number; weight: number; note: string }[];
  narratives: string[];
  suspicious: string[];
  llmSummary?: string;
  social?: { mentions: number; uniqueAuthors: number; engagement: number; newestAt?: number; checkedAt: number };
  bot1?: Bot1Eval;
  createdAt: number;
}

export interface Bot1Component {
  id: 'smart' | 'dev' | 'volume' | 'pressure' | 'concentration' | 'rug' | 'momentum';
  label: string;
  score: number | null;
  weight: number;
  note: string;
}

export interface Bot1ExitPlan {
  stopLossPct: number;
  trailingStopPct: number;
  timeStopMin: number;
  takeProfits: { pct: number; sellFraction: number }[];
}

export interface Bot1Eval {
  score: number;
  confidence: number;
  decision: 'buy' | 'watch' | 'skip';
  sizeUsd: number;
  components: Bot1Component[];
  blockers: string[];
  missingSecurity: string[];
  exitPlan: Bot1ExitPlan;
  entryReason: string;
  summary: string;
}

export interface TakeProfitLevel {
  pct: number; // gain % from entry
  sellFraction: number; // fraction of ORIGINAL position to sell
  done: boolean;
}

export interface Position {
  id: string;
  strategy: string;
  chain: Chain;
  address: string;
  symbol: string;
  name: string;
  imageUrl?: string;
  status: 'open' | 'closed';
  openedAt: number;
  closedAt?: number;
  sizeUsd: number; // initial USD spent (incl. fees)
  entryPrice: number; // effective USD per token incl. slippage
  currentPrice: number;
  peakPrice: number;
  initialTokenAmount: number;
  tokenAmount: number; // remaining
  costBasisUsd: number; // remaining cost basis
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  pnlPct: number; // total pnl % vs sizeUsd
  stopLossPrice: number;
  trailingActive: boolean;
  takeProfits: TakeProfitLevel[];
  feesUsd: number;
  entryReason: string;
  exitReason?: string;
  securityScore: number;
  aiScore: number;
  confidence: number;
  lastPriceAt: number;
  entryLiquidityUsd?: number;
  liquidityUsd?: number;
  exitPlan?: Bot1ExitPlan;
  bot1Score?: number;
  scoreBreakdown?: Bot1Component[];
  bot1Flags?: string[];
}

export interface Trade {
  id: string;
  positionId: string;
  strategy: string;
  chain: Chain;
  address: string;
  symbol: string;
  side: 'buy' | 'sell';
  time: number;
  usdValue: number; // gross USD in (buy) or out (sell) before fees
  tokenAmount: number;
  price: number; // effective USD per token
  feeUsd: number;
  slippagePct: number;
  priceImpactPct: number;
  quoteSource: string; // 'jupiter' | 'cpmm-model'
  reason: string;
  pnlUsd?: number;
}

export interface Notification {
  id: number;
  time: number;
  level: 'info' | 'success' | 'warn' | 'error';
  title: string;
  message: string;
  read: boolean;
}

export interface SourceStatus {
  name: string;
  ok: boolean;
  lastOk?: number;
  lastError?: string;
  lastErrorAt?: number;
  calls: number;
  errors: number;
  enabled: boolean;
  note?: string;
  rateLimited?: number;
  lastRateLimitedAt?: number;
}

export interface Settings {
  chains: Record<Chain, boolean>;
  autoTrade: boolean;
  primaryStrategy: string;
  positionSizes: number[];
  maxPositionUsd: number;
  maxOpenPositions: number;
  maxExposureUsd: number;
  dailyMaxLossUsd: number;
  minSecurityScore: number;
  minAiScore: number;
  minLiquidityUsd: number;
  maxTokenAgeMin: number;
  allowBondingCurve: boolean;
  stopLossPct: number;
  trailingStopPct: number;
  takeProfits: { pct: number; sellFraction: number }[];
  timeStopMin: number;
  slippageBps: number;
  priorityFeeSol: number;
  evmGasUsd: Record<'base' | 'ethereum' | 'bsc', number>;
  reentryCooldownMin: number;
  telegramAlerts: boolean;
  llmEnabled: boolean;
}

export interface StrategyParams {
  minSecurityScore: number;
  minAiScore: number;
  minLiquidityUsd: number;
  stopLossPct: number;
  trailingStopPct: number;
  takeProfits: { pct: number; sellFraction: number }[];
  timeStopMin: number;
  requireSmartMoney: boolean;
  sizeMultiplier: number;
  maxOpenPositions: number;
}

export interface StrategyDef {
  id: string;
  name: string;
  description: string;
  params: StrategyParams;
}

export interface PortfolioSummary {
  strategy: string;
  startingCapital: number;
  cash: number;
  equity: number;
  positionsValue: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
  totalPnlPct: number;
  totalFees: number;
  openPositions: number;
  closedPositions: number;
  wins: number;
  losses: number;
  winRate: number; // 0..1
  maxDrawdownPct: number;
  todayPnl: number;
}

export interface BotStatus {
  mode: 'paper';
  running: boolean;
  killSwitch: boolean;
  startedAt: number;
  uptimeSec: number;
  lastScanAt?: number;
  tokensTracked: number;
  scansCompleted: number;
  sources: SourceStatus[];
  version: string;
}

export type WsMessage =
  | { type: 'status'; data: BotStatus }
  | { type: 'portfolio'; data: PortfolioSummary }
  | { type: 'token'; data: TokenRow }
  | { type: 'position'; data: Position }
  | { type: 'trade'; data: Trade }
  | { type: 'notification'; data: Notification }
  | { type: 'smart'; data: SmartActivity }
  | { type: 'equity'; data: EquityPoint };

export interface EquityPoint {
  t: number;
  equity: number;
  cash: number;
  pnl: number;
}

export interface TrackedWallet {
  address: string;
  label: string;
  source: 'manual' | 'auto';
  addedAt: number;
  trades: number;
  lastActive?: number;
  note?: string;
}

export interface SmartActivity {
  time: number;
  wallet: string;
  label: string;
  mint: string;
  symbol?: string;
  side: 'buy' | 'sell';
  solAmount: number;
  usd?: number;
}

export interface EarlyStats {
  mint: string;
  createdAt: number;
  creator: string;
  devInitialBuyPct: number;
  devSold: boolean;
  buys: number;
  sells: number;
  uniqueBuyers: number;
  volumeSol: number;
  snipers: { count: number; pctSupply: number };
  bundle: { wallets: number; pctSupply: number };
  lastMarketCapSol: number;
  migrated: boolean;
}

export interface NarrativeRow {
  keyword: string;
  count: number;
  avgChange1h: number;
  volume1h: number;
  tokens: string[];
}

export interface InsightBucket {
  dimension: string;
  label: string;
  trades: number;
  winRate: number;
  avgPnlPct: number;
  pnlUsd: number;
}

export interface TestSession {
  id: string;
  startedAt: number;
  startCapital: number;
  durationHours?: number;
  endsAt?: number;
  ended?: boolean;
}

export interface TestArchiveSummary {
  id: string;
  startedAt: number;
  endedAt: number;
  startCapital: number;
  primaryStrategy: string;
  reason: string;
  strategies: Record<string, PortfolioSummary>;
}

export interface Insights {
  strategy: string;
  totalClosed: number;
  currentClosed?: number;
  archivedClosed?: number;
  buckets: InsightBucket[];
  recommendations: string[];
}

export interface StrategyInfo {
  id: string;
  name: string;
  description: string;
  params: StrategyParams;
  isPrimary: boolean;
  summary: PortfolioSummary;
}

export interface TokenDetail {
  token: TokenRow | null;
  security: SecurityReport | null;
  analysis: AiAnalysis | null;
  early: EarlyStats | null;
}

/* ---------- PWA / integrations (web-only API shapes) ---------- */

export type IntegrationState = 'ok' | 'degraded' | 'error' | 'idle' | 'off' | 'not_integrated';

export interface IntegrationReport {
  id: string;
  name: string;
  category: string;
  state: IntegrationState;
  configured: boolean;
  key: { env: string; set: boolean; masked: string | null; required: boolean } | null;
  usedFor: string[];
  decisionImpact: string;
  freePlan: string;
  ourLimit: string;
  errorHandling: string;
  expectedEverySec: number | null;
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

export interface IntegrationResult {
  id: string;
  name: string;
  keyed: boolean;
  configured: boolean;
  /** null = not configured / skipped */
  ok: boolean | null;
  ms?: number;
  detail: string;
  cost: string;
}

export interface PriceTick {
  t: number;
  price: number;
  liq: number | null;
  mc: number | null;
}

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
