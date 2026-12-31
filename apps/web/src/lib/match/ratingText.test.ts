import { expect, it } from 'vitest';
import { assessMoves, type RatingAnalysis, type RatingCandidate } from '@uttt/core';
import { aiReading, assessmentLoss, calibrationText, checkText, conflict, consequence, explanation, gradeText, lossText, stepEvidence, takeaway, uniqueSave } from './ratingText';

const draw: RatingCandidate = { id: 0, low: .5, high: .5, exact: true, score: .5, estimate: .34 };

it('校准说明按复查单轮次数、宫内规则手数和实际有校准的落点统计', () => {
  const analysis: RatingAnalysis = { choices: [draw], proved: 1, elapsedMs: 1, nodes: 1, weakUnits: 64, units: 1998 };
  expect(calibrationText(analysis, 6, 'scoring')).toContain('第 7 步');
  expect(calibrationText(analysis, 7, 'scoring')).toContain('每轮不足');
  expect(calibrationText({ ...analysis, units: 2000 }, 7, 'scoring')).toContain('无适用');
  expect(calibrationText({ ...analysis, units: 200002 }, 7, 'standard')).toContain('每轮超过');
  expect(calibrationText({ ...analysis, choices: [draw, { ...draw, id: 2, rawRates: [.1, .2, .7] }] },
    7, 'standard')).toBe('1 / 2 个落点已校准');
});

it('比较 AI 与证明时只引用确能保和的落点，不把另一处更高的估分说成证明', () => {
  const unknown = { id: 1, exact: false, low: 0, high: 1, score: .8, estimate: .8 };
  const lost = { id: 2, exact: true, low: 0, high: 0, score: 0, estimate: .9 };
  const raw: RatingAnalysis = { choices: [unknown, draw, lost], proved: 2, units: 128, weakUnits: 0, nodes: 100, elapsedMs: 1 };
  const policy = { reversal: 0, tolerance: .06 };
  const summary = (i: number) => takeaway(assessMoves(raw, policy)[i]!, raw, id => ['二宫二格', '二宫五格', '二宫六格'][id]!);
  expect(summary(2)).toBe('AI 首选必负，二宫二格能保和');
  raw.choices = [draw, lost];
  expect(summary(1)).toBe('AI 首选必负，只有二宫二格能保和');
  expect(summary(0)).toBe('只有这步能保和，AI 另有首选');
});

it('快慢标记比较同结果着法的步数，区间只报快慢，隐藏步数时不报差值', () => {
  const summary = (score: number, steps: RatingCandidate['steps'][], settings = {}) => {
    const choices = steps.map((d, id) => ({ ...draw, id, score, low: score, high: score, steps: d }));
    const raw = { choices, proved: choices.length, units: 128, weakUnits: 0, nodes: 100, elapsedMs: 1 };
    const [first] = assessMoves(raw, { reversal: 0, tolerance: .06 });
    return takeaway(first!, raw, String, settings);
  };
  expect(summary(1, [7, 13, 13])).toContain('至少快 6 步');
  expect(summary(1, [7, 7, 13])).toContain('2 个落点并列最快');
  expect(summary(1, [7, { lower: 9, upper: 13 }])).toBe('所有落点都能赢，这步能最快取胜');
  expect(summary(0, [10, 6, 4])).toContain('至少多撑 4 步');
  expect(summary(1, [7, 13], { goal: 'outcome' })).toBe('所有落点的胜负和结果相同');
});

it('复核跨档与计分用同一边界', () => {
  const ai = { loss: .02, grade: 'good', checks: [.013, .023], leader: 0, unstable: false } as const;
  const row = { actual: draw, loss: null, grade: 'unrated', ai, exact: false, brilliant: false } as const;
  expect(checkText(row)).toBe('');
  expect(checkText({ ...row, ai: { ...ai, checks: [.05 - Number.EPSILON, .061] } })).not.toContain('跨过');
  expect(checkText({ ...row, ai: { ...ai, checks: [.01, .10] } })).toContain('5、10 分');
  expect(lossText(.04999)).toBe('<5');
  expect(lossText(.01999)).toBe('2.0');
});

it('已证后果区分错失胜局、错失和棋和胜转负，未排除并列时不标唯一', () => {
  const read = (bounds: [number, number][]) => {
    const choices = bounds.map(([low, high], id) => ({ id, low, high, exact: low === high }));
    const raw = { choices, proved: choices.filter(c => c.exact).length, units: 0, weakUnits: 0, nodes: 100, elapsedMs: 1 };
    return assessMoves(raw, { reversal: 0, tolerance: .06 }).map(c => consequence(c, raw));
  };
  expect(read([[1,1],[.5,.5],[0,0]])).toEqual(['唯一胜着', '错失胜局', '胜转负']);
  expect(read([[.5,.5],[0,0]])).toEqual(['唯一保和', '错失和棋']);
  expect(read([[.5,1],[0,0]])).toEqual(['唯一不败', '至少损失 50 分']);
  expect(read([[1,1],[0,1]])).toEqual(['保持胜势', '']);
  expect(read([[.5,.5],[0,1],[0,0]])).toEqual(['', '', '至少损失 50 分']);
  expect(read([[.5,.5],[0,.5]])).toEqual(['守住和棋', '']);
  expect(read([[0,1],[0,0]])).toEqual(['已证最优', '']);
});

it('并列 AI 首选只要一着已证更差就有分歧，可能更差或全部同分都不算', () => {
  const raw: RatingAnalysis = { choices: [draw, { id: 1, exact: true, low: 0, high: 0, estimate: draw.estimate },
    { id: 2, exact: true, low: 0, high: 0, estimate: .1 }], proved: 3, units: 4, weakUnits: 0, nodes: 100, elapsedMs: 1 };
  const rate = () => assessMoves(raw, { reversal: 0, tolerance: .06 });
  expect(rate().map(c => uniqueSave(c, raw))).toEqual([true, false, false]);
  expect(rate().every(c => conflict(c, raw))).toBe(true);
  raw.choices[2]!.estimate = draw.estimate;
  expect(conflict(rate()[0]!, raw)).toBe(false);
  raw.choices[2]!.estimate = .1;
  raw.choices[1] = { ...raw.choices[1]!, exact: false, high: .5 };
  raw.proved--;
  expect(conflict(rate()[0]!, raw)).toBe(false);
});

it('保和着的最佳评级仍是估计，必负着已证严重失误但不能显示精确损失', () => {
  const analysis: RatingAnalysis = {
    nodes: 0, elapsedMs: 1, proved: 2, units: 0, weakUnits: 0,
    choices: [draw, { id: 1, low: 0, high: 1, exact: false, score: .3, estimate: .3 },
      { id: 2, low: 0, high: 0, exact: true, score: 0, estimate: .1, steps: { lower: 18, upper: 34 } }],
  };
  const entries = assessMoves(analysis, { reversal: 0, tolerance: .06 });
  expect(gradeText(entries[0]!)).toContain('AI 首选');
  expect(gradeText(entries[0]!)).toContain('求解必和');
  expect(assessmentLoss(entries[0]!)).toBe('—');
  expect(gradeText(entries[2]!)).toContain('AI 严重失误');
  expect(gradeText(entries[2]!)).toContain('求解损失 ≥50 分');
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

it('简报按可证明的界限区分唯一保和着和其他可能保和的落点，不用缺失的估分判同分', () => {
  const raw: RatingAnalysis = { choices: [draw, { id: 1, exact: true, low: 0, high: 0, estimate: .62 },
    { id: 2, exact: true, low: 0, high: 0 }], proved: 3, units: 0, weakUnits: 0, nodes: 100, elapsedMs: 1 };
  const entry = () => assessMoves(raw, { reversal: 0, tolerance: .06 })[1]!;
  expect(aiReading(entry())).toBe('未完成');
  expect(takeaway(entry(), raw, () => '二宫二格')).toBe('只有二宫二格能保和');
  raw.choices[2] = { id: 2, exact: false, low: 0, high: .5 };
  raw.proved--;
  expect(takeaway(entry(), raw, () => '二宫二格')).toBe('二宫二格能保和');
});
