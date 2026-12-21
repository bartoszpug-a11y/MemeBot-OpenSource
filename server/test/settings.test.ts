import { beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db.js';
import { getSettings, resetSettingsCache, setPrimaryStrategy, strategyParams, updateSettings } from '../src/trading/settings.js';

beforeAll(() => {
  openDb(':memory:');
  resetSettingsCache();
});

describe('settings guard rails', () => {
  it('defaults match the spec', () => {
    const s = getSettings();
    expect(s.positionSizes).toEqual([5, 10, 15, 20, 30]);
    expect(s.maxPositionUsd).toBe(30);
    expect(s.chains.solana).toBe(true);
  });
  it('clamps maxPositionUsd to 30 and filters sizes', () => {
    const s = updateSettings({ maxPositionUsd: 500, positionSizes: [5, 7, 30, 50, 100] });
    expect(s.maxPositionUsd).toBe(30);
    expect(s.positionSizes).toEqual([5, 30]);
  });
  it('drops sizes above a lower max', () => {
    const s = updateSettings({ maxPositionUsd: 15, positionSizes: [5, 10, 15, 20, 30] });
    expect(s.positionSizes).toEqual([5, 10, 15]);
  });
  it('falls back to 5 when nothing valid', () => {
    expect(updateSettings({ positionSizes: [1, 2] }).positionSizes).toEqual([5]);
  });
  it('persists and merges chains', () => {
    updateSettings({ chains: { base: true } as never });
    resetSettingsCache();
    const s = getSettings();
    expect(s.chains.base).toBe(true);
    expect(s.chains.solana).toBe(true);
  });
  it('primary strategy takes params from settings', () => {
    setPrimaryStrategy('conservative');
    expect(getSettings().primaryStrategy).toBe('conservative');
    expect(strategyParams('conservative').minSecurityScore).toBe(78);
    updateSettings({ minSecurityScore: 81 });
    expect(strategyParams('conservative').minSecurityScore).toBe(81);
    expect(strategyParams('balanced').minSecurityScore).toBe(65);
  });
});
