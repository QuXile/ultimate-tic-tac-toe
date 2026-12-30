import { expect, it } from 'vitest';
import { assessMoves, type RatingAnalysis, type RatingCandidate } from '@uttt/core';
import { assessmentLoss, explanation, gradeText, stepEvidence } from './ratingText';

const draw: RatingCandidate = { id: 0, low: .5, high: .5, exact: true, score: .5, estimate: .34 };

it('保和着的最佳评级仍是估计，必负着已证严重失误但不能显示精确损失', () => {
  const analysis: RatingAnalysis = {
    nodes: 0, elapsedMs: 1, proved: 2, units: 0, weakUnits: 0,
    choices: [draw, { id: 1, low: 0, high: 1, exact: false, score: .3, estimate: .3 },
      { id: 2, low: 0, high: 0, exact: true, score: 0, steps: { lower: 18, upper: 34 } }],
  };
  const entries = assessMoves(analysis, { reversal: 0, tolerance: .06 });
  expect(gradeText(entries[0]!)).toContain('AI 估计 · 已证必和');
  expect(assessmentLoss(entries[0]!)).toBe('≈0.0');
  expect(gradeText(entries[2]!)).toContain('严重失误 · 评级已证 · 必负 · 损失 ≥50 分');
  expect(explanation(entries[2]!, analysis)).toContain('若存在必胜着');
  expect(stepEvidence(entries[2]!.actual, true, true)).toContain('18～34 步');
});

it('区分未求、尚未求得、部分和完整的保和长度，不把未知步数排除在外', () => {
  expect(stepEvidence(draw, false, true)).toContain('不追查步数');
  expect(stepEvidence(draw, true, true)).toContain('未判明步数是否唯一');
  const draws = [19, 20, 22];
  const describe = (complete: boolean) => stepEvidence({ ...draw, steps: { draws, complete } }, true, true);
  expect(describe(false)).toContain('19～20、22 步，可能还有其他长度');
  expect(describe(true)).toContain('全部保和步数为 19～20、22 步');
});
