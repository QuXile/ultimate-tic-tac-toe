import { expect, it } from 'vitest';
import { normalizeAppSettings, resolveAppSettings } from './appSettings';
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

it('自动建议按回合分别计时，关闭某一方不覆盖其小数秒延迟', () => {
  expect(resolveAppSettings({})).toMatchObject({ hintDelayMs: null, aiHintDelayMs: null });
  expect(resolveAppSettings({ hintTurns: 'both' })).toMatchObject({ hintDelayMs: 5000, aiHintDelayMs: 0 });
  const human = normalizeAppSettings({ hintTurns: 'human', hintDelaySeconds: 0, aiHintDelaySeconds: 1.25 });
  expect(resolveAppSettings(human)).toMatchObject({ hintDelayMs: 0, aiHintDelayMs: null });
  const ai = normalizeAppSettings({ ...human, hintTurns: 'ai' });
  expect(resolveAppSettings(ai)).toMatchObject({ hintDelayMs: null, aiHintDelayMs: 1250 });
  expect(resolveAppSettings({ ...ai, hintTurns: 'both' })).toMatchObject({ hintDelayMs: 0, aiHintDelayMs: 1250 });
});

it('旧共用延迟只在缺少 AI 延迟时复制，保留后来单独设置的 0 秒', () => {
  const saved = normalizeAppSettings({ hintTurns: 'both', hintDelaySeconds: 1.2 });
  expect(resolveAppSettings(saved)).toMatchObject({ hintDelayMs: 1200, aiHintDelayMs: 1200 });
  expect(resolveAppSettings({ ...saved, aiHintDelaySeconds: 0 })).toMatchObject({ hintDelayMs: 1200, aiHintDelayMs: 0 });
});

it('迁移早期双开关时保留各自的延迟，再次读取沿用新选择', () => {
  expect(resolveAppSettings({ autoAiHint: true })).toMatchObject({ hintDelayMs: null, aiHintDelayMs: 0 });
  const saved = normalizeAppSettings({ autoHint: true, autoAiHint: true, aiHintDelaySeconds: 1.5, hintMarks: 'hover' });
  expect(saved).toMatchObject({ hintTurns: 'both', hintDelaySeconds: 5, aiHintDelaySeconds: 1.5, hintMarks: 'hover' });
  expect(normalizeAppSettings({ ...saved, hintMarks: 'off' })['hintMarks']).toBe('off');
  expect(saved).not.toHaveProperty('autoHint');
  expect(resolveAppSettings({ ...saved, autoHint: true, hintTurns: 'off' })).toMatchObject({ hintDelayMs: null, aiHintDelayMs: null });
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
