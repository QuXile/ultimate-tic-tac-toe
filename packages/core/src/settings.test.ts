import { expect, it } from 'vitest';
import { APP_SETTINGS, normalizeAppSettings, resolveAppSettings } from './appSettings';
import { EVALUATIONS } from './evaluation';
import { formatPercent1 } from './format';
import { gameRule as rule } from './rules';
import { checkSettings, describeSetting } from './settings';
import { SEARCH_MS_MAX } from './ai/util';
import { ci95, MAX_PLAYOUTS } from './winRate';

it('首步限制不合法时保留原文，棋盘尺寸越界时只报尺寸问题', () => {
  const defs = rule.settings();
  const settings = { ...rule.defaults(), firstCells: '5:1-4,6-9' };
  const bad = checkSettings(defs, settings);
  expect(bad.values['firstCells']).toBe(settings.firstCells);
  expect(Object.keys(bad.errors)).toEqual(['firstCells']);
  const oversized = checkSettings(defs, { ...settings, cols: 6, firstCells: '800' });
  expect(Object.keys(oversized.errors)).toEqual(['cols']);
});

it('自动建议区分关闭和立即显示，保留小数秒', () => {
  expect(resolveAppSettings({}).hintDelayMs).toBeNull();
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 0 }).hintDelayMs).toBe(0);
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 1.2 }).hintDelayMs).toBe(1200);
});

it('胜率估算遵循开关与上下限，面板中的误差与实际计算一致', () => {
  const values = { winRatePlayouts: MAX_PLAYOUTS + 1, winRateTimeLimitMs: SEARCH_MS_MAX + 1 };
  expect(resolveAppSettings(values).winRateBudget).toEqual({ playouts: MAX_PLAYOUTS, timeLimitMs: SEARCH_MS_MAX });
  const off = { ...values, winRateEnabled: false };
  expect(checkSettings(APP_SETTINGS, off).ok).toBe(true);
  expect(resolveAppSettings(off).winRateBudget).toEqual({ playouts: 0, timeLimitMs: 0 });
  expect(resolveAppSettings({ winRateEngine: 'mcts', winRateMethod: 'duel', winRatePairs: 5, winRateMovePlayouts: 300 }).winRateBudget)
    .toEqual({ playouts: 10, timeLimitMs: 0, movePlayouts: 300 });
  const count = APP_SETTINGS.find(def => def.key === 'winRatePlayouts')!;
  expect(describeSetting(count, { winRatePlayouts: 300 })).toContain(formatPercent1(ci95(0.5, 300)));
});

it('三项评估分别保留搜索预算和目标误差，切换算法不串用', () => {
  const options = {
    winRateEngine: 'gnn', winRateModel: 'test', winRateSearch: 'puct', winRateVisits: 64, puctTimeLimitMs: 4,
    winRateTimeLimitMs: 600, winRatePlayouts: 5000,
    fairnessEngine: 'gnn', fairnessModel: 'second', fairnessSearch: 'verify', fairnessVisits: 12, fairnessTolerance: 0,
    heatmapPlayouts: 512, heatmapTolerance: .001,
  };
  const first = resolveAppSettings(options);
  expect(first.winRateBudget).toMatchObject({ timeLimitMs: 4, neural: { mode: 'puct', model: 'test', visits: 64 } });
  expect(first.fairnessBudget).toMatchObject({ timeLimitMs: 0, playouts: 2, neural: { mode: 'verify', model: 'second', visits: 12 } });
  expect(first.heatmapBudget).toEqual({ timeLimitMs: 0, playouts: 512 });
  expect([first.fairnessTolerance, first.heatmapTolerance]).toEqual([0, .001]);
  const next = resolveAppSettings({ ...options, winRateEngine: 'mcts', heatmapEngine: 'gnn', heatmapModel: 'map' });
  expect(next.winRateBudget).toEqual({ timeLimitMs: 600, playouts: 5000 });
  expect(next.fairnessBudget).toEqual(first.fairnessBudget);
  expect(next.heatmapBudget.neural).toMatchObject({ mode: 'value', model: 'map', visits: 1 });
});

it('从默认方法独立时复制每步强度，不覆盖各自预算、目标或开关', () => {
  const raw = normalizeAppSettings({
    evaluationMethod: 'duel', evaluationMovePlayouts: 800, winRatePairs: 4, heatmapEnabled: false,
    fairnessTolerance: .005, heatmapPlayouts: 1024,
  });
  const a = resolveAppSettings(raw);
  expect(a.winRateBudget).toEqual({ playouts: 8, timeLimitMs: 0, movePlayouts: 800 });
  expect(a.fairnessBudget).toEqual({ ...a.winRateBudget, playouts: 2 });
  expect(a.heatmapBudget.playouts).toBe(0);
  const b = resolveAppSettings({ ...raw, ...EVALUATIONS.fairness.snapshot(raw),
    evaluationEngine: 'gnn', evaluationModel: 'dual', evaluationSearch: 'verify', evaluationVisits: 96 });
  expect(b.winRateBudget).toMatchObject({ playouts: 8, neural: { mode: 'verify', model: 'dual', visits: 96 } });
  expect(b.fairnessBudget).toEqual(a.fairnessBudget);
  expect(b.fairnessTolerance).toBe(.005);
  expect(b.heatmapBudget).toEqual(a.heatmapBudget);
});
