import { expect, it } from 'vitest';
import { resolveAppSettings } from './appSettings';
import { gameRule as rule } from './rules';
import { checkSettings } from './settings';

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
  expect(resolveAppSettings({ autoAiHint: true })).toMatchObject({ hintDelayMs: null, aiHintDelayMs: 0 });
  expect(resolveAppSettings({ autoHint: true, autoAiHint: true, aiHintDelaySeconds: 1.5 }))
    .toMatchObject({ hintDelayMs: 5000, aiHintDelayMs: 1500 });
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 0 }).hintDelayMs).toBe(0);
  expect(resolveAppSettings({ autoHint: true, hintDelaySeconds: 1.2 }).hintDelayMs).toBe(1200);
});

it('公平性与首步热力图独立选择评估方法、搜索预算和目标误差', () => {
  const options = {
    fairnessEngine: 'gnn', fairnessModel: 'second', fairnessSearch: 'verify', fairnessVisits: 12, fairnessTolerance: 0,
    heatmapPlayouts: 512, heatmapTolerance: .001,
  };
  const first = resolveAppSettings(options);
  expect(first.fairnessBudget).toMatchObject({ timeLimitMs: 0, playouts: 2, neural: { mode: 'verify', model: 'second', visits: 12 } });
  expect(first.heatmapBudget).toEqual({ timeLimitMs: 0, playouts: 512 });
  expect([first.fairnessTolerance, first.heatmapTolerance]).toEqual([0, .001]);
  const next = resolveAppSettings({ ...options, heatmapEngine: 'gnn', heatmapModel: 'map' });
  expect(next.fairnessBudget).toEqual(first.fairnessBudget);
  expect(next.heatmapBudget.neural).toMatchObject({ mode: 'value', model: 'map', visits: 1 });
});

it('关闭一项评估不会停掉另一项的换边对弈', () => {
  const a = resolveAppSettings({ fairnessMethod: 'duel', fairnessMovePlayouts: 800, heatmapEnabled: false });
  expect(a.fairnessBudget).toEqual({ playouts: 2, timeLimitMs: 0, movePlayouts: 800 });
  expect(a.heatmapBudget.playouts).toBe(0);
});
