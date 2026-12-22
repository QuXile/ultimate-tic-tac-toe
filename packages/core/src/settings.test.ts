import { expect, it } from 'vitest';
import { APP_SETTINGS, resolveAppSettings } from './appSettings';
import { formatPercent1 } from './format';
import { RULES } from './rules';
import { checkSettings, describeSetting } from './settings';
import { ci95 } from './winRate';

it('第一步限制不合法时保留原文，棋盘尺寸越界时只报尺寸问题', () => {
  for (const rule of RULES) {
    const defs = rule.settings();
    const settings = { ...rule.defaults(), firstCells: '5:1-4,6-9' };
    const bad = checkSettings(defs, settings);
    expect(bad.values['firstCells']).toBe(settings.firstCells);
    expect(Object.keys(bad.errors)).toEqual(['firstCells']);
    const oversized = checkSettings(defs, { ...settings, cols: 6, firstCells: '800' });
    expect(Object.keys(oversized.errors)).toEqual(['cols']);
  }
});

it('自动建议区分关闭和立即显示，保留小数秒', () => {
  expect(resolveAppSettings({}).hintDelayMs).toBeNull();
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 0 }).hintDelayMs).toBe(0);
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 1.2 }).hintDelayMs).toBe(1200);
});

it('胜率估算遵循开关与上下限，面板中的误差与实际计算一致', () => {
  const values = { winRatePlayouts: 1_500_000, winRateTimeLimitMs: 80_000 };
  expect(resolveAppSettings(values).winRateBudget).toEqual({ playouts: 1_000_000, timeLimitMs: 60_000 });
  const off = { ...values, winRateMethod: 'off' };
  expect(checkSettings(APP_SETTINGS, off).ok).toBe(true);
  expect(resolveAppSettings(off).winRateBudget).toEqual({ playouts: 0, timeLimitMs: 0 });
  expect(resolveAppSettings({ winRateMethod: 'duel', winRatePairs: 5, winRateMovePlayouts: 300 }).winRateBudget)
    .toEqual({ playouts: 10, timeLimitMs: 0, movePlayouts: 300 });
  const count = APP_SETTINGS.find(def => def.key === 'winRatePlayouts')!;
  expect(describeSetting(count, { winRatePlayouts: 300 })).toContain(formatPercent1(ci95(0.5, 300)));
});
