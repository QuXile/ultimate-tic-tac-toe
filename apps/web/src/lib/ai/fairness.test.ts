import { afterEach, expect, it, vi } from 'vitest';
import { ANY_OPENING, evaluatePosition, gameRule, presetSettings, type WinRateBudget } from '@uttt/core';
import { createEstimateHost } from '../host';
import { fairness, heatmap } from './fairness';

vi.mock('../host', () => ({ createEstimateHost: vi.fn() }));
vi.mock('../../../models/catalog', () => ({ isSymmetricModel: () => true }));

afterEach(() => {
  fairness.stop(true);
  heatmap.stop(true);
  vi.useRealTimers();
});

it.each([true, false])('空盘与全盘热力图共用首步预测，后端对称授权为 %s', async symmetric => {
  vi.useFakeTimers();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const infer = vi.fn(async () => {
    await pending;
    return { wdl: Float32Array.of(0, 0, 2) };
  });
  const predict = Object.assign(infer, { symmetric });
  vi.mocked(createEstimateHost).mockImplementation(() => ({
    estimate: request => ({
      result: request.budget.neural?.mode === 'verify'
        ? Promise.resolve({ wins: [1, 0] as const, draws: 1, playouts: 2, plies: 100, elapsedMs: 300, decided: false, truncated: false })
        : Promise.resolve(evaluatePosition(gameRule, request, async () => predict)),
      cancel() {},
    }),
    dispose() {},
  }));
  const budget: WinRateBudget = {
    playouts: 0, timeLimitMs: 0, neural: { mode: 'value', model: 'forecast-' + symmetric, visits: 1, exploration: 0 },
  };
  const settings = { ...gameRule.defaults(), ...ANY_OPENING };
  const opening = (mask: number) => ({ ...settings, firstCells: '3x3:0,0,0,0,' + mask + ',0,0,0,0' });
  fairness.watch(gameRule, opening(32), budget, 0);
  heatmap.watch(gameRule, settings, budget, 0);
  const before = [fairness.snapshot(), heatmap.snapshot()];
  await vi.advanceTimersByTimeAsync(200);
  expect(infer).toHaveBeenCalledTimes(1);
  release();
  await vi.runAllTimersAsync();
  const count = symmetric ? 15 : 81;
  expect(infer).toHaveBeenCalledTimes(count);
  // 已发布的旧快照保持不变，固定格无需移动光标即可收到新读数。
  for (const snapshot of before) expect(snapshot.points[0]?.prediction).toBeUndefined();
  const map = heatmap.snapshot();
  expect(map.groups).toHaveLength(count);
  expect(map.covered).toBe(81);
  expect(fairness.snapshot().points[0]!.prediction).toMatchObject({
    opening: { board: 4, cell: 5 }, probabilities: map.points[41]!.prediction!.probabilities,
  });
  fairness.watch(gameRule, opening(10), budget, 0, false);
  expect(fairness.snapshot().points[0]!.prediction).toMatchObject({
    opening: { board: 4, cell: 1 }, visits: symmetric ? 1 : 2,
  });
  expect(infer).toHaveBeenCalledTimes(count);
  expect(fairness.snapshot().points[0]!.tally.playouts).toBe(0);
  const verify: WinRateBudget = { ...budget, playouts: 2, neural: { ...budget.neural!, mode: 'verify', visits: 16 } };
  fairness.watch(gameRule, opening(10), verify, 0);
  heatmap.watch(gameRule, settings, verify, 0);
  await vi.advanceTimersByTimeAsync(200);
  expect(fairness.snapshot().points[0]!.tally.playouts).toBe(2);
  expect(heatmap.snapshot().points.filter(p => p.tally.playouts)).toHaveLength(1);
  expect(heatmap.snapshot().points[1]!.prediction).toBeDefined();
  heatmap.stop(true);
  expect(infer).toHaveBeenCalledTimes(count);
  fairness.watch(gameRule, { ...presetSettings('scoring-default'), firstBoards: '*', firstCells: opening(32).firstCells }, budget, 0);
  await vi.runAllTimersAsync();
  expect(infer).toHaveBeenCalledTimes(count + 1);
});

it('缩略图只复用对应的进度，切换规则清除旧色块，暂停逐格不影响整局', async () => {
  vi.useFakeTimers();
  const estimate = vi.fn(() => ({
    result: Promise.resolve({ wins: [1, 0] as const, draws: 1, playouts: 2, plies: 100, elapsedMs: 300, decided: false, truncated: false }),
    cancel() {},
  }));
  vi.mocked(createEstimateHost).mockImplementation(() => ({ estimate, dispose() {} }));
  const budget = { playouts: 2, timeLimitMs: 0, movePlayouts: 16 };
  const settings = gameRule.defaults();
  const show = (active: boolean) => heatmap.watch(gameRule, settings, budget, 0, active);
  show(false);
  expect(heatmap.snapshot().points).toHaveLength(0);
  show(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(estimate).toHaveBeenCalledTimes(1);
  show(false);
  expect(heatmap.snapshot()).toMatchObject({ covered: 1, state: 'paused' });
  fairness.watch(gameRule, settings, budget, 0);
  await vi.advanceTimersByTimeAsync(200);
  expect(estimate).toHaveBeenCalledTimes(2);
  expect(fairness.snapshot().covered).toBe(1);
  heatmap.watch(gameRule, presetSettings('scoring-default'), budget, 0, false);
  expect(heatmap.snapshot().covered).toBe(0);
  show(false);
  expect(heatmap.snapshot().covered).toBe(1);
  show(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(heatmap.snapshot().covered).toBe(2);
});
