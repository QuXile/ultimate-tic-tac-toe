import { assessMoves } from '@uttt/core';
import { expect, it } from 'vitest';
import { ratingSummary } from './ratingSummary';

it('双方的次数与首次定位只使用统计范围内本方的实着，快慢标记不增加计分样本', () => {
  const choices = [24, 12, 10].map((steps, id) => ({
    id, steps, low: 0, high: 0, score: 0, exact: true, estimate: .09 - id * .04,
  }));
  const [longest, other] = assessMoves({ choices, proved: 3, nodes: 1, elapsedMs: 1, units: 128, weakUnits: 1 },
    { reversal: .1, tolerance: .06 });
  const entries = [other, longest, undefined, other, longest, longest, longest];
  const rows = entries.map((_, i) => ({ player: i % 2 ? 1 as const : 0 as const }));
  const first = ratingSummary(entries, rows, 0, 6);
  expect(first.marks.get('longest')).toEqual({ first: 5, count: 1 });
  expect(first.marks.get('loss')).toEqual({ first: 1, count: 2 });
  expect(first.marks.get('best')).toEqual({ first: 5, count: 1 });
  expect(first.ai.count).toBe(2);
  expect(first.proof.count).toBe(0);
  const second = ratingSummary(entries, rows, 1, 6);
  expect(second.marks.get('longest')).toEqual({ first: 2, count: 2 });
  expect(second.solvedCount).toBe(3);
  expect(ratingSummary(entries, rows, 1, 6, { goal: 'outcome' }).marks.has('longest')).toBe(false);
});
