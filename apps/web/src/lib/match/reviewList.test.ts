import { expect, it } from 'vitest';
import { assessMoves, type RatingAnalysis, type RatingCandidate } from '@uttt/core';
import { ratingSummary } from '../ai/ratingSummary';
import { adjacent, candidateRows, reviewGroups } from './reviewList';
import { conflictChoice, points } from './ratingText';

function choices(candidates: RatingCandidate[], played = -1) {
  const analysis: RatingAnalysis = { choices: candidates, proved: candidates.filter(c => c.exact).length, elapsedMs: 1, nodes: 1, units: 128, weakUnits: 1 };
  const rows = assessMoves(analysis, { reversal: .1, tolerance: .06 });
  return { analysis, choices: rows, ...rows.at(played)! };
}

it('共用估算仍区分逐点证明，折叠时保留固定的实际落点和各自的步数', () => {
  const base = { representative: 0, estimate: .9, low: 0, high: 1, exact: false };
  const lost = { ...base, low: 0, high: 0, exact: true };
  const { choices: rows } = choices([
    { ...base, id: 0 }, { ...base, id: 1 }, { ...lost, id: 9, steps: 4 }, { ...lost, id: 11, steps: 6 },
    { ...base, id: 12, representative: 12, estimate: .3 },
  ]);
  const group = candidateRows(rows, 9, 'groups', 'advice', 1);
  expect(group.list.map(r => r.actual.id)).toEqual([1, 9, 11, 12]);
  expect(group.count.get(1)).toBe(2);
  expect(candidateRows(rows, 9, '1', 'rate', 0, 0, id => id === 12 ? 40 : 0).list.map(r => r.actual.id)).toEqual([12, 9, 11]);
  expect(rows.map(r => r.actual.id)).toEqual([0, 1, 9, 11, 12]);
});

it('按落子方的 AI 估分排序，求解胜率、初看和未知值均不代替本轮估分', () => {
  const lost = { low: 0, high: 0, exact: true, score: 0 };
  const { choices: rows } = choices([
    { ...lost, id: 66, steps: 6, estimate: 0 },
    { ...lost, id: 68, steps: 6, weak: .7 },
    { ...lost, id: 70, steps: 2, estimate: .125 },
    { ...lost, id: 65, steps: 1, estimate: .0001 },
  ]);
  const sorted = candidateRows(rows, 9, 'all', 'estimate', 68).list;
  expect(sorted.map(r => points(r.actual.estimate))).toEqual(['12.5', '<0.1', '0.0', '—']);
  expect(rows.map(r => r.actual.id)).toEqual([66, 68, 70, 65]);
});

it('全部必负且 AI 都估 0 分时不评级，按估分排序仍保留两着并列最长抵抗', () => {
  const { choices: rows } = choices([66, 68, 70, 65].map((id, i) => ({
    id, low: 0, high: 0, exact: true, score: 0, estimate: 0, steps: [6, 6, 2, 1][i],
  })));
  const sorted = candidateRows(rows, 9, 'all', 'estimate', 68).list;
  expect(sorted.every(r => !r.ai && r.aiReason === 'flat')).toBe(true);
  expect(sorted.map(r => r.tempo)).toEqual(['longest', 'longest', undefined, undefined]);
});

it('折算胜率相同但胜和负分布不同的候选仍可分别查看', () => {
  const base = { representative: 0, estimate: .5, low: 0, high: 1, exact: false };
  const { choices: rows } = choices([
    { ...base, id: 0, rates: [.4, .2, .4] },
    { ...base, id: 1, rates: [.1, .8, .1] },
    { ...base, id: 2, rates: [.1, .8, .1] },
  ]);
  const group = candidateRows(rows, 9, 'groups', 'advice', 2);
  expect(group.list.map(r => r.actual.id)).toEqual([0, 2]);
  expect(group.count.get(2)).toBe(2);
});

it('定位按可见的逐步证明分组，未确认是哪种损失时不猜测错失胜局或和棋', () => {
  const win = { id: 0, low: 1, high: 1, exact: true, estimate: .2 };
  const draw = { ...win, low: .5, high: .5 };
  const lost = { id: 1, low: 0, high: 0, exact: true, estimate: .6 };
  const groups = reviewGroups([choices([draw, lost]), undefined,
    choices([win, { ...lost, high: .5, exact: false }]), choices([win, lost])]);
  const hits = (key: string) => groups.find(g => g.key === key)!.steps;
  expect(hits('best')).toEqual([1, 3, 4]);
  expect(hits('blunder')).toEqual([]);
  expect(hits('loss')).toEqual([1, 4]);
  expect(hits('upper')).toEqual([3]);
  expect(hits('key')).toEqual([1, 3, 4]);
  expect(hits('lostDraw')).toEqual([1]);
  expect(hits('lostWin')).toEqual([4]);
  expect(hits('conflict')).toEqual([1, 3, 4]);
  expect(hits('missing')).toEqual([2]);
  expect(adjacent(hits('key'), 2)).toBe(3);
  expect(adjacent(hits('key'), 1, true)).toBe(4);
  expect(adjacent(hits('key'), 4)).toBe(1);
  expect(adjacent([], 2)).toBeUndefined();
});

it('AI 低估唯一胜着时，定位同时保留 AI 失误与求解必胜，不受棋谱单标影响', () => {
  const best = { id: 0, low: 0, high: 1, exact: false, estimate: .8 };
  const played = { ...best, id: 1, estimate: .67 };
  const groups = reviewGroups([choices([best, played]), choices([best, { ...played, estimate: .4 }]),
    choices([{ ...played, low: 1, exact: true }, { ...best, high: .5 }], 0)], { bothMarks: false });
  const hits = (key: string) => groups.find(g => g.key === key)!.steps;
  expect(hits('mistake')).toEqual([1, 3]);
  expect(hits('blunder')).toEqual([2]);
  expect(hits('key')).toEqual([1, 2, 3]);
  expect(hits('win')).toEqual([3]);
  expect(hits('lostWin')).toEqual([]);
});

it('并列首选中只有另一着已证更差时，分歧指向该着而非同分的第一着', () => {
  const win = { id: 0, low: 1, high: 1, exact: true, estimate: .8 };
  const entry = choices([win, { id: 1, low: 0, high: .5, exact: false, estimate: .8 },
    { id: 2, low: 0, high: 0, exact: true, estimate: .4 }]);
  expect(entry.ai?.leader).toBe(0);
  expect(conflictChoice(entry)).toBe(entry.analysis.choices[1]);
});

it('分支统计与定位共享特殊首选和快慢角标的步号，关闭步数不清除求解结果', () => {
  const best = { id: 0, estimate: .8, first: .8, second: .8, low: 0, high: 1, exact: false };
  const other = { ...best, id: 1, estimate: .5, first: .5, second: .5 };
  const entries = [
    choices([best, other], 0),
    choices([{ ...best, weak: .2 }, { ...other, weak: .5 }], 0),
    ...[1, 0].map(score => choices([1, 3].map((steps, id) => ({
      id, score, low: score, high: score, exact: true, steps: score ? steps : 4 - steps,
    })), 0)),
  ];
  const groups = reviewGroups(entries);
  const hits = (key: string) => groups.find(g => g.key === key)!.steps;
  expect(hits('best')).toEqual([1, 2]);
  expect(hits('critical')).toEqual([1]);
  expect(hits('brilliant')).toEqual([2]);
  expect(hits('fastest')).toEqual([3]);
  expect(hits('longest')).toEqual([4]);
  const summary = ratingSummary(entries, entries.map(() => ({ player: 0 })), 0, entries.length);
  for (const [key, { first, count }] of summary.marks) {
    expect(hits(key)[0]).toBe(first);
    expect(hits(key)).toHaveLength(count);
  }
  const hidden = reviewGroups(entries, { goal: 'outcome' });
  expect(hidden.filter(g => g.section === 'proof' && g.steps.length).map(g => g.key)).toEqual(['win', 'loss']);
  expect(hidden.find(g => g.key === 'key')!.steps).toEqual([1, 2]);
});

it('评估不可见时，仍可按原步号定位备注，不将有备注的步骤推断为未分析', () => {
  const groups = reviewGroups([], undefined, [5, 76]);
  expect(groups.filter(g => g.steps.length)).toEqual([{ key: 'note', title: '有备注', section: 'other', steps: [5, 76] }]);
});
