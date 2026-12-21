// Guard test: MemeBot-OpenSource is a paper-trading simulator. It must never be able to hold keys,
// sign or send transactions. This test fails the build if wallet/signing code or libraries appear.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { config } from '../src/core/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs|js)$/.test(name) ? [p] : [];
  });
}

const FORBIDDEN: [RegExp, string][] = [
  [/@solana\/web3\.js|@solana\/kit|@solana\/spl-token/, 'Solana SDK (can sign transactions)'],
  [/\bethers\b|\bviem\b|\bweb3\b['"]/, 'EVM wallet library'],
  [/\bKeypair\b|secretKey|fromSecretKey|signTransaction|sendTransaction|sendRawTransaction/, 'key or signing API'],
  [/\bbs58\b|bip39|mnemonic|(?<!VAPID_)PRIVATE_KEY|WALLET_KEY|seed ?phrase/i, 'wallet key material (VAPID web-push keys are allowed)'],
  [/pumpportal\.fun\/api\/trade|\/swap\/v1\/swap\b|\/swap-instructions/, 'trade/swap execution endpoint'],
];

describe('paper trading only', () => {
  it('trading mode is hard-coded to paper', () => {
    expect(config.tradingMode).toBe('paper');
  });

  it('source code contains no wallet, signing or swap-execution code', () => {
    const hits: string[] = [];
    for (const f of files(path.join(root, 'src'))) {
      const txt = readFileSync(f, 'utf8');
      for (const [re, what] of FORBIDDEN) if (re.test(txt)) hits.push(`${path.relative(root, f)}: ${what}`);
    }
    expect(hits).toEqual([]);
  });

  it('no wallet or signing libraries in dependencies', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /solana|ethers|viem|web3|bs58|bip39|tweetnacl|wallet/i.test(d))).toEqual([]);
  });
});
