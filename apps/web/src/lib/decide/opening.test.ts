import { expect, it } from 'vitest';
import { emptyTally, resolveGrid } from '@uttt/core';
import type { Sample } from '../ai/fairness';
import { balancedStarts, masksForStarts, openingCount, openingResult, rankOpenings } from './opening';

function point(x: number, o: number): Sample {
  return { tally: { ...emptyTally(), playouts: x + o, wins: [x, o] }, checks: [], tolerance: Infinity };
}

it('开局评估按对称组排名，保留均衡点两侧的并列结果并逐宫应用', () => {
  const corner = point(7, 3), edge = point(4, 6), center = point(6, 4);
  const { best, even } = rankOpenings({
    points: [corner, edge, center, point(0, 0), edge, corner],
    groups: [[2], [4, 1], [3], [5, 0]],
  });
  expect(best).toEqual([0, 5]);
  expect(even).toEqual([1, 2, 4]);
  expect(masksForStarts(resolveGrid({ cols: 2, rows: 2, k: 2 }), even)).toEqual([6, 1, 0, 0]);
});

it('逐手验证达到 30 局才改用实际对局，模型预测不计作样本', () => {
  const sample = point(13, 16);
  sample.prediction = {
    engine: 'value', model: 'test', probabilities: [.6, .2, .2], visits: 1,
    proven: false, elapsedMs: 1, decided: false, playouts: 0,
  };
  expect(openingResult(sample)).toBe(sample.prediction);
  sample.tally = point(14, 16).tally;
  expect(openingResult(sample)).toBe(sample.tally);
});

it('按得分筛选均衡首步，包含两侧边界与和棋，排除空样本', () => {
  const draw = point(2, 2);
  draw.tally = { ...draw.tally, draws: 6, playouts: 10 };
  const predicted = point(0, 0);
  predicted.prediction = {
    engine: 'value', model: 'test', probabilities: [.36, .34, .30], visits: 1,
    proven: false, elapsedMs: 1, decided: false, playouts: 0,
  };
  const points = [point(53, 47), point(47, 53), point(54, 46), point(0, 0), draw, predicted];
  expect(balancedStarts(points, 3)).toEqual([0, 1, 4, 5]);
  expect(balancedStarts(points, 0)).toEqual([4]);
  expect(openingCount([1 << 24, 0, 7])).toBe(4);
});
