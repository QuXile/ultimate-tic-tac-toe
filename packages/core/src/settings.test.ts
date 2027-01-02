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

it('公平性与热力图共用评估方法，分别保留采样方式、搜索预算和目标误差', () => {
  const options = normalizeAppSettings({
    fairnessEngine: 'gnn', heatmapModel: 'old', fairnessSearch: 'verify', fairnessVisits: 12, fairnessTolerance: 0,
    heatmapPlayouts: 512, heatmapTolerance: .001,
  });
  expect(options).not.toHaveProperty('fairnessEngine');
  expect(options).not.toHaveProperty('heatmapModel');
  const first = resolveAppSettings(options, { engine: 'gnn', gnn: 'shared', exploration: .4 });
  expect(first.fairnessBudget.neural).toEqual({ mode: 'verify', model: 'shared', visits: 12, exploration: .4 });
  expect(first.heatmapBudget.neural).toMatchObject({ mode: 'value', model: 'shared', visits: 1 });
  expect([first.fairnessTolerance, first.heatmapTolerance]).toEqual([0, .001]);
  const next = resolveAppSettings(options, { engine: 'mcts', mcts: 'classic' });
  expect(next.fairnessBudget.strategy).toBe('classic');
  expect(next.heatmapBudget).toEqual({ strategy: 'classic', timeLimitMs: 0, playouts: 512 });
});

it('当前评估和首步热力图独立开关，跟随时始终使用当前评估的每步强度', () => {
  const settings = { fairnessMethod: 'duel', fairnessMovePlayouts: 800, separateHeatmap: false };
  const duel = { playouts: 2, timeLimitMs: 0, movePlayouts: 800 };
  expect(resolveAppSettings({ ...settings, heatmapEnabled: false })).toMatchObject({
    fairnessBudget: duel, heatmapBudget: { playouts: 0 },
  });
  expect(resolveAppSettings({ ...settings, fairnessEnabled: false })).toMatchObject({
    fairnessBudget: { playouts: 0 }, heatmapBudget: duel,
  });
});

it('旧总开关和仅逐格迁移后保留原来的启用状态及实际计算方式', () => {
  const old = {
    openingEnabled: true, fairnessEnabled: false, heatmapEnabled: true, separateHeatmap: false,
    fairnessSearch: 'verify', fairnessVisits: 64, heatmapSearch: 'value', heatmapVisits: 8,
  };
  const disabled = normalizeAppSettings({ ...old, openingEnabled: false });
  expect(disabled).not.toHaveProperty('openingEnabled');
  expect(normalizeAppSettings(disabled)).toMatchObject({ fairnessEnabled: false, heatmapEnabled: false });
  const ai = { engine: 'gnn', gnn: 'shared' };
  const values = normalizeAppSettings(old);
  expect(resolveAppSettings(values, ai)).toMatchObject({ fairnessBudget: { playouts: 0 }, heatmapBudget: { neural: { mode: 'value' } } });
  const linked = { ...values, separateHeatmap: false };
  expect(resolveAppSettings(linked, ai).heatmapBudget.neural).toMatchObject({ mode: 'verify', visits: 64 });
  const split = resolveAppSettings({ ...linked, fairnessEnabled: true, separateHeatmap: true, heatmapSearch: 'verify' }, ai);
  expect([split.fairnessBudget.neural?.visits, split.heatmapBudget.neural?.visits]).toEqual([64, 8]);
  const quick = resolveAppSettings({ ...linked, fairnessEnabled: true, fairnessPlayouts: 1024, heatmapPlayouts: 128 });
  expect([quick.fairnessBudget.playouts, quick.heatmapBudget.playouts]).toEqual([1024, 128]);
});
