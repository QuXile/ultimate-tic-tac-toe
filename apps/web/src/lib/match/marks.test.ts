import { expect, it } from 'vitest';
import { assessMoves, type RatingAnalysis } from '@uttt/core';
import { aiSymbol, boardMarkMode, centerMarkSize, hasBothMarks, hasMark, keySource, MARK_GAP, pairSize, solved, visibleMarks } from './marks';
import { ratingSummary } from '../ai/ratingSummary';
import { gradeText } from './ratingText';
import { recommendation } from '../decide/rate';

const analysis: RatingAnalysis = { nodes: 1, elapsedMs: 1, units: 128, weakUnits: 0, proved: 2,
  choices: [
    { id: 1, estimate: .359, low: .5, high: .5, exact: true, score: .5 },
    { id: 2, estimate: .577, low: 0, high: 0, exact: true, score: 0 },
  ] };
const both = { bothMarks: true, goal: 'steps' };

it('AI 首选可以必负，优先显示证明并保留原始估分', () => {
  const choices = assessMoves(analysis, { reversal: 0, tolerance: .06 });
  const loss = choices[1]!;
  expect(aiSymbol(loss)).toBe('best');
  expect(visibleMarks(loss)).toEqual({ result: 'loss' });
  expect(visibleMarks({ ...loss, actual: { ...loss.actual, high: .5 } })).toEqual({ result: 'upper' });
  expect(visibleMarks({ ...loss, actual: { ...loss.actual, high: 1 } })).toEqual({ ai: 'best' });
  expect(keySource(loss)).toBe('proof');
  expect(keySource(choices[0]!)).toBe('ai');
  expect(recommendation(choices)?.actual.id).toBe(1);
  expect(loss.actual.estimate).toBe(.577);
});

it('当前落子独立于历史和候选密度，悬停可临时补足未常驻的标记', () => {
  const [draw, loss] = assessMoves(analysis, { reversal: 0, tolerance: .06 });
  const quiet = { ...loss!, loss: 0 };
  const settings = { board: 'key', boardCurrent: true, boardHover: true };
  expect(boardMarkMode(quiet, 'history', settings)).toBe('hover');
  expect(boardMarkMode(draw!, 'history', settings)).toBe('always');
  expect(boardMarkMode(quiet, 'current', settings, 'off')).toBe('always');
  const none = { board: 'off', boardCurrent: false, boardHover: false };
  expect(boardMarkMode(loss!, 'history', none)).toBeUndefined();
  expect(boardMarkMode(loss!, 'current', { ...none, board: 'all' }, 'all')).toBeUndefined();
  expect(boardMarkMode(loss!, 'current', { ...none, boardHover: true })).toBe('hover');
  expect(boardMarkMode(loss!, 'candidate', settings, 'off')).toBeUndefined();
  expect(boardMarkMode(loss!, 'candidate', none, 'hover')).toBe('hover');
  expect(boardMarkMode(draw!, 'candidate', none, 'key')).toBe('always');
  expect(boardMarkMode(quiet, 'candidate', none, 'key')).toBe('hover');
  expect(boardMarkMode(quiet, 'candidate', none, 'key', true)).toBe('always');
  expect(boardMarkMode(quiet, 'current', none, 'key', true)).toBeUndefined();
});

it('双标可以并列显示分歧和部分界限，切换显示不改变重点、导出和读屏说明', () => {
  const rows = assessMoves(analysis, { reversal: 0, tolerance: .06 });
  const [draw, loss] = [rows[0]!, rows[1]!];
  const upper = { ...loss, actual: { ...loss.actual, high: .5, exact: false } };
  expect(visibleMarks(loss, both)).toEqual({ ai: 'best', result: 'loss' });
  expect(visibleMarks(draw, both)).toEqual({ ai: 'blunder', result: 'draw' });
  expect(visibleMarks(upper, both)).toEqual({ ai: 'best', result: 'upper' });
  for (const row of [draw, loss, upper]) {
    expect(hasBothMarks(row, both)).toBe(true);
    expect(hasBothMarks(row)).toBe(false);
    expect(visibleMarks(row, both, true)).toEqual(visibleMarks(row));
    expect(keySource(row, both)).toBe(keySource(row));
    expect(gradeText(row, both)).toBe(gradeText(row));
  }
});

it('双标按格宽等比缩小，放不下两个 14 像素的图标时保留原尺寸单标', () => {
  expect(pairSize(19, 40)).toBe(19);
  expect(pairSize(19, 30)).toBe(14);
  expect(pairSize(19, 29)).toBe(0);
  expect(pairSize(13, 40)).toBe(0);
  for (const width of [36, 40, 56, 70, 120]) {
    const available = width * .84;
    const size = pairSize(centerMarkSize(width), available);
    expect(size).toBeGreaterThanOrEqual(14);
    expect(2 * size + MARK_GAP).toBeLessThanOrEqual(available);
  }
});

it('未完成一轮估算时标记为待算，双标仍保留已有的求解结果', () => {
  const unknown = { ...analysis.choices[1]!, high: 1, exact: false, score: .577 };
  const make = (estimate?: number, weak?: number) => assessMoves({
    ...analysis, proved: 1, choices: [analysis.choices[0]!, { ...unknown, estimate, weak }],
  }, { reversal: 0, tolerance: .06 });
  const rated = make(.577)[1]!;
  expect(visibleMarks(rated)).toEqual({ ai: 'best' });
  expect(hasBothMarks(rated, both)).toBe(false);
  expect(visibleMarks(rated, both)).toEqual({ ai: 'best' });
  for (const [draw, missing] of [make(), make(undefined, .5)]) {
    expect(visibleMarks(draw!)).toEqual({ result: 'draw' });
    expect(visibleMarks(draw!, both)).toEqual({ ai: 'missing', result: 'draw' });
    expect(visibleMarks(missing!, both)).toEqual({ ai: 'missing' });
    expect(visibleMarks(missing!)).toEqual({ ai: 'missing' });
    expect(gradeText(missing!)).toBe('AI 估分未完成');
    expect(hasMark(missing!)).toBe(true);
  }
});

it('唯一合法着、对称等价和全部同分各用独立方标，求解同结果不覆盖 AI 判断', () => {
  const draw = analysis.choices[0]!;
  const policy = { reversal: 0, tolerance: .06 };
  const forced = assessMoves({ ...analysis, choices: [draw], proved: 1 }, policy)[0]!;
  const tied = { ...draw, id: 2 };
  const symmetric = assessMoves({ ...analysis, equivalent: true, choices: [draw, tied] }, policy)[0]!;
  const flat = assessMoves({ ...analysis, choices: [draw, { ...analysis.choices[1]!, estimate: draw.estimate }] }, policy)[0]!;
  expect(symmetric.reason).toBe('equal');
  expect(gradeText(symmetric)).toContain('对称等价');
  expect(gradeText(flat)).toContain('AI 全部同分');
  const rows = [forced, symmetric, flat];
  expect(rows.map(aiSymbol)).toEqual(['forced', 'symmetric', 'flat']);
  for (const row of rows) {
    expect(visibleMarks(row)).toEqual({ result: 'draw' });
    expect(hasBothMarks(row, both)).toBe(true);
    expect(visibleMarks(row, both)).toEqual({ ai: aiSymbol(row), result: 'draw' });
    expect(visibleMarks(row, both, true)).toEqual({ result: 'draw' });
  }
  const stats = ratingSummary(rows, rows.map(() => ({ player: 0 as const })), 0, rows.length);
  expect(stats.grades).toEqual([]);
  expect(stats.ai.count).toBe(0);
  expect(stats.solvedCount).toBe(3);
  const close = assessMoves({ ...analysis, choices: [draw, { ...tied, estimate: .35901 }] }, policy);
  expect(aiSymbol(close[1]!)).toBe('best');
});

it('多处 AI 并列首选，只给 7 步胜的落点标闪电', () => {
  const choices = [1, 1, 1, .904, .94, .933].map((estimate, id) => ({
    id, estimate, low: 1, high: 1, exact: true, score: 1, steps: id === 0 ? 7 : 13,
  }));
  const rows = assessMoves({ ...analysis, choices, proved: choices.length }, { reversal: 0, tolerance: .06 });
  const first = rows[0]!;
  expect(visibleMarks(first)).toEqual({ result: 'win', tempo: 'fastest' });
  expect(visibleMarks(first, both)).toEqual({ ai: 'best', result: 'win', tempo: 'fastest' });
  expect(rows.filter(row => visibleMarks(row).tempo)).toEqual([first]);
  expect(keySource(first)).toBe('proof');
  expect(visibleMarks(first, { goal: 'outcome' }).tempo).toBeUndefined();
});

it('全部必负时，最长抵抗的沙漏在双标缩为单标后仍保留，关闭步数后同步隐藏', () => {
  const choices = [24, 12, 10].map((steps, id) => ({
    id, estimate: [.009, 0, .001][id]!, low: 0, high: 0, exact: true, score: 0, steps,
  }));
  const rows = assessMoves({ ...analysis, choices, proved: choices.length }, { reversal: 0, tolerance: .06 });
  const first = rows[0]!;
  expect(visibleMarks(first, both)).toEqual({ ai: 'best', result: 'loss', tempo: 'longest' });
  expect(visibleMarks(first, both, true)).toEqual({ result: 'loss', tempo: 'longest' });
  expect(gradeText(first, both)).toContain('最长抵抗');
  for (const goal of ['outcome', 'off']) {
    const settings = { ...both, goal };
    expect(visibleMarks(first, settings, true)).toEqual({ result: 'loss' });
    expect(gradeText(first, settings)).not.toContain('最长抵抗');
  }
});

it('特殊评级只占一档，详情统计保留被证明覆盖的 AI 评级', () => {
  const best = assessMoves(analysis, { reversal: 0, tolerance: .06 })[1]!;
  const critical = { ...best, critical: true, tempo: 'longest' as const };
  const alsoBrilliant = { ...best, brilliant: true };
  const entries = [critical, alsoBrilliant, best];
  const rows = entries.map(() => ({ player: 0 as const }));
  const shown = ratingSummary(entries, rows, 0, 3);
  expect(shown.grades).toEqual([{ grade: 'best', count: 3 }]);
  expect(shown.special).toEqual([{ grade: 'critical', count: 1 }, { grade: 'brilliant', count: 1 }]);
  expect(shown.longest).toBe(1);
  expect(gradeText(critical)).toContain('AI 关键着');
  expect(gradeText(alsoBrilliant)).toContain('AI 妙手');
});

it('得分圆标只覆盖有明确结果或界限的五种情况', () => {
  expect([[1,1],[.5,1],[.5,.5],[0,.5],[0,0],[0,1]].map(([low, high]) => solved({ low: low!, high: high! })))
    .toEqual(['win', 'lower', 'draw', 'upper', 'loss', undefined]);
});
