import { expect, it } from 'vitest';
import { appSettingDefaults, availableModels, EVALUATIONS, gameRule, normalizeAppSettings, type AISeat } from '@uttt/core';
import { copiedEvaluation, copiedSeat, evaluationMethod, evaluationPatch, evaluationSource, seatMethod, seatTrials, sections } from './copy';
import { ratingDefaults } from './ratingSettings';

const models = availableModels(gameRule.defaults(), []);
const seat = (aiId: string, settings: AISeat['settings']): AISeat => ({ kind: 'ai', aiId, settings });
const opening = appSettingDefaults();
const target = (id: typeof sections[number]['id'], list = models) =>
  ({ id, raw: id === 'rating' ? ratingDefaults : opening, models: list });

it('棋手间完整复制当前算法的设置，混合决策只给评估传 MCTS 分量', () => {
  const dual = seat('dual', { strategy: 'auto', minimaxStrategy: 'separate', budget: 'both', iterations: 700, timeLimitMs: 1200, noteInfo: true });
  const other = seat('dual', { iterations: 600, noteInfo: false });
  const next = copiedSeat(dual, other, models).seat;
  expect(next).toEqual(dual);
  expect(next.settings).not.toBe(dual.settings);
  expect(other.settings['iterations']).toBe(600);
  const from = seatMethod(dual)!;
  expect(copiedEvaluation(target('rating'), from).patch).toEqual({ engine: 'mcts', mcts: 'auto', limit: 'step', stepMs: 1200 });
  expect(copiedEvaluation(target('fairness'), from).patch).toEqual({
    fairnessEngine: 'mcts', fairnessStrategy: 'auto', fairnessMethod: 'duel', fairnessMovePlayouts: 700,
  });
  expect(seatMethod(seat('minimax', { strategy: 'auto' }))).toBeUndefined();
});

it('完整复制棋手仍须确认试用，沿用当前模型不重复询问', () => {
  const current = seat('mcts', { noteInfo: false });
  const previous = seat('gnn', { model: 'auto', visits: 132, noteInfo: false });
  const origin = seat('gnn', { model: 'experimental', visits: 384, noteInfo: true });
  const list = { ...models, available: [{ id: 'experimental', name: '试验模型', heads: 'dual' as const, verified: false }] };
  const next = copiedSeat(origin, previous, list, current).seat;
  expect(next.settings).toEqual(origin.settings);
  expect(seatTrials(next, current, list)).toEqual(['试验模型']);
  expect(seatTrials(next, origin, list)).toEqual([]);
});

it('手动选择分析方法仍只变更当前算法及其策略或模型', () => {
  for (const { id } of sections) for (const engine of ['mcts', 'gnn'] as const) {
    const method = { engine, key: engine === 'gnn' ? 'model-1' : 'auto' };
    const changes = evaluationPatch(id, method);
    expect(Object.keys(changes)).toHaveLength(2);
    expect(evaluationMethod(id, changes)).toEqual(method);
  }
});

it('公平性和首步热力图整组互传，含关闭、持续评估及其他模式的用量，不改无关设置', () => {
  const raw = { ...opening, fairnessEnabled: false, fairnessTolerance: 0, fairnessMethod: 'duel',
    fairnessMovePlayouts: 824, fairnessPlayouts: 160, fairnessSearch: 'verify', fairnessVisits: 333, fairnessExploration: 2.8 };
  const { patch, scope } = copiedEvaluation(target('heatmap'), evaluationSource('fairness', raw));
  expect(scope).toContain('持续评估');
  expect(Object.keys(patch).sort()).toEqual(EVALUATIONS.heatmap.all.map(f => f.key).sort());
  expect(patch).toMatchObject({ heatmapEnabled: false, heatmapTolerance: 0, heatmapMovePlayouts: 824, heatmapPlayouts: 160,
    heatmapMethod: 'duel', heatmapSearch: 'verify', heatmapVisits: 333, heatmapExploration: 2.8 });
  const saved = normalizeAppSettings({ ...raw, ...patch });
  const back = copiedEvaluation(target('fairness'), evaluationSource('heatmap', saved)).patch;
  expect(Object.keys(back)).toHaveLength(EVALUATIONS.fairness.all.length);
  expect({ ...raw, ...back }).toEqual(raw);
  const inactive = evaluationSource('fairness', { ...raw, fairnessModel: 'missing' });
  expect(copiedEvaluation(target('heatmap'), inactive).patch).not.toHaveProperty('heatmapModel');
});

it('逐手用量与每步限时可分别给棋手增加上限，按批和按候选的用量不混用', () => {
  const timed = seat('mcts', { strategy: 'auto', budget: 'time', timeLimitMs: 850, iterations: 912, noteInfo: false });
  const duel = evaluationSource('fairness', { ...opening, fairnessMethod: 'duel', fairnessMovePlayouts: 480 });
  expect(copiedSeat(duel, timed, models).seat.settings).toEqual({ ...timed.settings, budget: 'both', iterations: 480 });
  expect(copiedSeat(evaluationSource('fairness', opening), timed, models).seat).toEqual(timed);
  expect(copiedEvaluation(target('heatmap'), seatMethod(timed)!).patch).toEqual({ heatmapEngine: 'mcts', heatmapStrategy: 'auto' });
  const work = seat('mcts', { strategy: 'auto', budget: 'work', iterations: 1500 });
  const analysis = evaluationSource('rating', { ...ratingDefaults, stepMs: 340, iterations: 2345 });
  expect(copiedSeat(analysis, work, models).seat.settings).toEqual({ ...work.settings, budget: 'both', timeLimitMs: 340 });
  expect(copiedEvaluation(target('fairness'), analysis).patch).toEqual({ fairnessEngine: 'mcts', fairnessStrategy: 'auto' });
});

it('引导搜索共享探索系数，按目标模型换算自动值，棋手直接选点不等于直接预测', () => {
  const value = { id: 'value', name: '纯价值', heads: 'value' as const, verified: true };
  const list = { ...models, available: [value] };
  const analysis = evaluationSource('rating', { ...ratingDefaults, engine: 'gnn', gnn: 'value', mode: 'puct', exploration: 0, visits: 130 });
  const previous = seat('gnn', { model: 'auto', mode: 'policy', budget: 'work', visits: 24 });
  expect(copiedSeat(analysis, previous, list).seat.settings).toMatchObject({ model: 'value', mode: 'puct', visits: 24, exploration: .45 });
  expect(copiedEvaluation(target('heatmap', list), analysis).patch).toEqual({
    heatmapEngine: 'gnn', heatmapModel: 'value', heatmapSearch: 'verify', heatmapExploration: .45,
  });
  expect(copiedEvaluation(target('rating', list), seatMethod(previous)!).patch).toEqual({ engine: 'gnn', gnn: 'auto' });
  const source = evaluationSource('heatmap', { ...opening, heatmapEngine: 'gnn', heatmapSearch: 'verify', heatmapVisits: 101, heatmapExploration: 2 });
  const ai = copiedSeat(source, previous, list).seat;
  expect(ai.settings).toMatchObject({ mode: 'puct', visits: 101, exploration: 2 });
  expect(copiedEvaluation(target('rating', list), source).patch).toEqual({ engine: 'gnn', gnn: 'auto', mode: 'puct', exploration: 2 });
  expect(copiedEvaluation(target('fairness', list), seatMethod(ai)!).patch).toMatchObject({ fairnessSearch: 'verify', fairnessVisits: 101, fairnessExploration: 2 });
});

it('超出目标范围时跳过该项，其他设置仍可复制', () => {
  const source = seatMethod(seat('mcts', { strategy: 'auto', budget: 'both', iterations: 524288, timeLimitMs: 5 }))!;
  const toRating = copiedEvaluation(target('rating'), source);
  expect(toRating.patch).toEqual({ engine: 'mcts', mcts: 'auto' });
  expect(toRating.scope).toContain('超出范围');
  expect(copiedEvaluation(target('fairness'), source).patch).toEqual({ fairnessEngine: 'mcts', fairnessStrategy: 'auto' });
  const neural = seatMethod(seat('gnn', { mode: 'puct', budget: 'work', visits: 2048, exploration: .3 }))!;
  const limited = copiedEvaluation(target('heatmap'), neural);
  expect(limited.scope).toContain('沿用每步访问 ' + opening['heatmapVisits'] + ' 次');
  expect(limited.patch).toEqual({
    heatmapEngine: 'gnn', heatmapModel: 'auto', heatmapSearch: 'verify', heatmapExploration: .3,
  });
});
