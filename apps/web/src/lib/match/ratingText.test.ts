import { expect, it } from 'vitest';
import { assessMoves, type RatingCandidate } from '@uttt/core';
import { rawAnalysis } from '../test/analysis';
import { aiReading, assessmentLoss, calibrationText, checkText, conflict, consequence, explanation, gradeText, lossSummary, lossText, specialEvidence, stepEvidence, takeaway, uniqueSave } from './ratingText';

const policy = { reversal: 0, tolerance: .06 };
const draw: RatingCandidate = { id: 0, low: .5, high: .5, exact: true, score: .5, estimate: .34 };

it('妙手被标为盲点时能追溯初看和两次复核，已证损失只用可靠下界', () => {
  const raw = rawAnalysis([
    { id: 0, weak: .6, first: .63, second: .62, estimate: .62, low: 0, high: 1, exact: false },
    { id: 1, weak: .4, first: .8, second: .82, estimate: .82, low: 0, high: .5, exact: false },
    { id: 2, weak: .7, first: .57, second: .65, estimate: .65, low: 1, high: 1, exact: true },
  ], 64);
  const choices = assessMoves(raw, { ...policy, reversal: .10 });
  const move = choices[1]!;
  const label = (id: number) => ['甲', '乙', '丙'][id]!;
  const evidence = specialEvidence(move, choices, label);
  expect(evidence?.title).toBe('AI 盲点 · 原判妙手（首选）');
  expect(evidence?.rows.map(r => [r.value, r.detail])).toEqual([
    ['40.0', '落后丙 30.0 分'], ['80.0', '领先甲 17.0 分'], ['82.0', '领先丙 17.0 分'],
    ['82.0', '领先丙 17.0 分'], ['至多和', '丙必胜，损失 ≥50 分'],
  ]);
  expect(gradeText(move)).toContain('初看 40.0 · 复核一 80.0 · 复核二 82.0');
  expect(specialEvidence(move, choices, label, { showBlindSpots: false })?.title).toBe('妙手 · 计入首选');
  const critical = assessMoves(raw, policy);
  expect(specialEvidence(critical[1]!, critical, label)?.title).toBe('AI 盲点 · 原判关键着（首选）');
});

it('并列首选仅说明已证有损失的落点，直接预测不补造初看或复核', () => {
  const choices = assessMoves(rawAnalysis([
    { ...draw, estimate: .7 }, { ...draw, id: 1, estimate: .7, low: 0, high: 0, score: 0 },
    { ...draw, id: 2, estimate: .6 },
  ]), policy);
  expect(specialEvidence(choices[0]!, choices, String)).toBeUndefined();
  const blind = choices[1]!;
  expect(specialEvidence(blind, choices, String)?.rows.map(row => row.stage)).toEqual(['本轮', '已证']);
  expect(specialEvidence(blind, choices, String)?.rows[0]?.detail).toContain('并列最高');
  expect(specialEvidence(blind, choices, String, { showBlindSpots: false })).toBeUndefined();
  expect(gradeText(blind)).not.toMatch(/初看|复核/);
});

it('陷阱复核与本轮同一首选比较，初看则对照当时最高分', () => {
  const choices = assessMoves(rawAnalysis([
    [.56, .8, .8, .8], [.6, .82, .76, .79], [.58, .69, .69, .69], [.6, .6, .6, .6],
  ].map(([weak, first, second, estimate], id) => ({
    id, weak, first, second, estimate, low: 0, high: 1, exact: false,
  })), 128), policy);
  const evidence = specialEvidence(choices[2]!, choices, id => ['甲', '乙', '丙', '丁'][id]!);
  expect(evidence?.title).toBe('陷阱 · 计入失误');
  expect(evidence?.rows.map(r => r.detail)).toEqual(['落后乙 2.0 分', '落后甲 11.0 分', '落后甲 11.0 分', '落后甲 11.0 分']);
  expect(specialEvidence(choices[3]!, choices, String)?.title).toBe('严重陷阱 · 计入严重失误');
});

it('唯一合法着和两路零损失不重复提示，双标时保留两路分歧', () => {
  const lost = { id: 1, exact: true, low: 0, high: 0, score: 0, estimate: .9 };
  const raw = rawAnalysis([draw], 128);
  const rate = () => assessMoves(raw, policy);
  const forced = rate()[0]!;
  expect(consequence(forced, raw)).toBe('唯一合法着');
  expect(takeaway(forced, raw, String)).toBe('');
  expect(lossSummary(forced, true)).toBe('');
  raw.choices = [draw, lost];
  raw.proved = 2;
  expect(lossSummary(rate()[1]!, true)).toBe('AI 损失 0.0 · 求解损失 50.0');
  expect(lossSummary(rate()[1]!, false)).toBe('已证损失 50.0 分');
  raw.choices[1] = { ...lost, estimate: .1 };
  expect(lossSummary(rate()[0]!, true)).toBe('');
});

it('校准说明按复查单轮次数、宫内规则手数和实际有校准的落点统计', () => {
  const analysis = rawAnalysis([draw], 1998, 64);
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
  const raw = rawAnalysis([unknown, draw, lost], 128);
  const summary = (i: number) => takeaway(assessMoves(raw, policy)[i]!, raw, id => ['二宫二格', '二宫五格', '二宫六格'][id]!);
  expect(summary(2)).toBe('AI 首选必负，二宫二格能保和');
  raw.choices = [draw, lost];
  expect(summary(1)).toBe('AI 首选必负，只有二宫二格能保和');
  expect(summary(0)).toBe('只有这步能保和，AI 另有首选');
});

it('快慢标记比较同结果着法的步数，区间只报快慢，隐藏步数时不报差值', () => {
  const summary = (score: number, steps: RatingCandidate['steps'][], settings = {}) => {
    const choices = steps.map((d, id) => ({ ...draw, id, score, low: score, high: score, steps: d }));
    const raw = rawAnalysis(choices, 128);
    const [first] = assessMoves(raw, policy);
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
    const raw = rawAnalysis(choices);
    return assessMoves(raw, policy).map(c => consequence(c, raw));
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
  const raw = rawAnalysis([draw, { id: 1, exact: true, low: 0, high: 0, estimate: draw.estimate },
    { id: 2, exact: true, low: 0, high: 0, estimate: .1 }], 4);
  const rate = () => assessMoves(raw, policy);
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
  const analysis = rawAnalysis([draw, { id: 1, low: 0, high: 1, exact: false, score: .3, estimate: .3 },
    { id: 2, low: 0, high: 0, exact: true, score: 0, estimate: .1, steps: { lower: 18, upper: 34 } }]);
  const entries = assessMoves(analysis, policy);
  expect(gradeText(entries[0]!)).toContain('AI 首选');
  expect(gradeText(entries[0]!)).toContain('求解必和');
  expect(assessmentLoss(entries[0]!)).toBe('—');
  expect(gradeText(entries[2]!)).toContain('AI 严重失误');
  expect(gradeText(entries[2]!)).toContain('求解损失 ≥50 分');
  expect(explanation(entries[2]!)).toContain('若存在必胜着');
  expect(stepEvidence(entries[2]!.actual, true)).toContain('18～34 步');
});

it('区分未求、尚未求得、部分和完整的保和长度，不把未知步数排除在外', () => {
  expect(stepEvidence(draw, false)).toContain('已关闭');
  expect(stepEvidence(draw, true)).toContain('未判明步数是否唯一');
  const draws = [19, 20, 22];
  const describe = (complete: boolean) => stepEvidence({ ...draw, steps: { draws, complete } }, true);
  expect(describe(false)).toContain('19～20、22 步，可能还有其他长度');
  expect(describe(true)).toContain('全部保和步数为 19～20、22 步');
});

it('简报按可证明的界限区分唯一保和着和其他可能保和的落点，不用缺失的估分判同分', () => {
  const raw = rawAnalysis([draw, { id: 1, exact: true, low: 0, high: 0, estimate: .62 },
    { id: 2, exact: true, low: 0, high: 0 }]);
  const entry = () => assessMoves(raw, policy)[1]!;
  expect(aiReading(entry())).toBe('未完成');
  expect(takeaway(entry(), raw, () => '二宫二格')).toBe('只有二宫二格能保和');
  raw.choices[2] = { id: 2, exact: false, low: 0, high: .5 };
  raw.proved--;
  expect(takeaway(entry(), raw, () => '二宫二格')).toBe('二宫二格能保和');
});
