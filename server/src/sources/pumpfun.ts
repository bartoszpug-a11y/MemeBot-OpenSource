import { getJson, registerSource } from '../core/http.js';

// pump.fun has no official public API; this is the endpoint its own frontend uses. It may change without notice.
registerSource('pumpfun', 3000, true, 'unofficial frontend API');

export interface PumpCoin {
  mint: string;
  name: string;
  symbol: string;
  description?: string;
  image_uri?: string;
  creator?: string;
  bonding_curve?: string;
  created_timestamp?: number;
  complete?: boolean;
  usd_market_cap?: number;
  market_cap_usd?: number;
  volume_1h_usd?: number;
  volume_24h_usd?: number;
  num_participants?: number;
  twitter?: string | null;
  telegram?: string | null;
  website?: string | null;
  is_currently_live?: boolean;
}

export const currentlyLive = (limit = 50) =>
  getJson<PumpCoin[]>('pumpfun', `https://frontend-api-v3.pump.fun/coins/currently-live?limit=${limit}&offset=0&includeNsfw=false`);
