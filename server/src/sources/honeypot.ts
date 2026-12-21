import { getJson, registerSource } from '../core/http.js';

// honeypot.is (free, EVM): simulates a buy+sell. Often has no pair for brand-new tokens (404).
registerSource('honeypot', 1500);

export interface HpResult {
  honeypotResult?: { isHoneypot: boolean; honeypotReason?: string };
  simulationResult?: { buyTax?: number; sellTax?: number; transferTax?: number };
  simulationSuccess?: boolean;
  summary?: { risk?: string; riskLevel?: number };
}

export const isHoneypot = (address: string, chainId: number) =>
  getJson<HpResult>('honeypot', `https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${chainId}`, { retries: 0 });
