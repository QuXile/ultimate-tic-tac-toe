import { expect, it } from 'vitest';
import type { RatingAnalysis, RatingMethod, RatingOptions } from '@uttt/core';
import { budgetPreview } from './ratingSettings';
import {
  changedResult, enqueue, estimateSource, hasEvidence, initialBasis, initialMs, initialPass, initialTiming, interrupt,
  mergedResult, nextStep, pathChange, reviewImpact, type AnalysisPath, type InitialResult,
} from './initialAnalysis';

const raw: RatingAnalysis = {
  nodes: 100, proofMs: 8, proofStop: 'nodes', elapsedMs: 12, units: 128, weakUnits: 16, proved: 0,
  choices: [
    { id: 1, low: .5, high: 1, score: .6, exact: false, rates: [.6, 0, .4], estimate: .6, first: .62, second: .58 },
    { id: 2, low: 0, high: 1, score: .5, exact: false, rates: [.4, .2, .4], estimate: .5, first: .51, second: .49 },
  ],
};
const options: RatingOptions = { proofNodes: 250_000, stepMs: 120, totalMs: 0, share: 0,
  method: { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 16 } };
const basis = initialBasis(options);
const row: InitialResult = { raw, basis, goal: 'outcome' };

it('同前缀追加只补新任务，换显示和收缩目标不重新排队，撤回或换分支丢弃旧任务', () => {
  const path: AnalysisPath = { scope: '局一', branch: 'a', prefixes: ['', '0.1'], goal: 'steps',
    method: JSON.stringify(basis), automatic: 'each:1' };
  const display = { ...options, bothMarks: true, exactRates: false, splitDraw: false, boardCurrent: true };
  expect(pathChange(path, { ...path, prefixes: [...path.prefixes], method: JSON.stringify(initialBasis(display)) }))
    .toMatchObject({ reset: false, changed: false, refill: false, endManual: false });
  const longer = { ...path, prefixes: [...path.prefixes, '0.1/1.2'], automatic: 'each:2' };
  expect(pathChange(path, longer)).toMatchObject({ changed: false, refill: true, appended: true });
  expect(pathChange(longer, { ...longer, prefixes: ['', '0.2', '0.2/1.2'] }).changed).toBe(true);
  expect(pathChange(longer, path)).toMatchObject({ changed: true, appended: false });
  expect(pathChange(path, { ...path, branch: 'b' })).toMatchObject({ reset: false, changed: true, refill: true });
  expect(pathChange(path, { ...path, goal: 'outcome' })).toMatchObject({ changed: false, refill: false });
  expect(pathChange(path, { ...path, goal: 'full' })).toMatchObject({ changed: false, refill: true });
});
const partial: RatingAnalysis = {
  nodes: 30, proofMs: 4, estimateStop: 'time', elapsedMs: 5, units: 0, weakUnits: 4, proved: 0,
  choices: [
    { id: 2, low: 0, high: 1, exact: false, rates: [.9, 0, .1], weak: .9, score: .9 },
    { id: 1, low: 0, high: .5, exact: false, rates: [.5, 0, .5], weak: .5, score: .5 },
  ],
};

it('改用时时先保留原表，重算超时按落点合入证明，不用一轮初看覆盖完整复查', () => {
  const next = { ...basis, stepMs: 500 };
  const prior = changedResult(row, next, 'steps')!;
  expect(prior.pendingChange).toBe('limit');
  expect(prior.raw).toBe(raw);
  const updated = mergedResult(prior, partial, 'steps', 'both', next);
  expect(updated).toMatchObject({ keptEstimate: true, retryStop: 'time', raw: { nodes: 130, proofMs: 12, units: 128, proved: 1 } });
  expect(updated.raw.choices.find(c => c.id === 1)).toMatchObject({ exact: true, score: .5, estimate: .6 });
  expect(updated.raw.choices.find(c => c.id === 2)!.estimate).toBe(.5);
  expect(raw.choices[0]!.high).toBe(1);
});

it('换方法去除旧估计，保留独立证明，未获得证据的结果可手动重试', () => {
  const changed = { ...basis, source: 'other', estimate: 'another' };
  const prior = changedResult(row, changed, 'steps')!;
  expect(prior.raw.choices.find(c => c.id === 1)).toMatchObject({ low: .5, high: 1 });
  expect(prior.raw.choices.every(c => !c.rates && c.second === undefined && c.weak === undefined)).toBe(true);
  expect(hasEvidence(prior.raw)).toBe(true);
  const empty = { ...raw, nodes: 0, choices: [1, 2].map(id => ({ id, low: 0, high: 1, exact: false })) };
  expect(hasEvidence(empty)).toBe(false);
  expect(hasEvidence({ ...empty, choices: empty.choices.map(c => ({ ...c, weak: .5, rates: [.4, .2, .4] })) })).toBe(false);
  expect(changedResult({ ...row, raw: empty }, changed, 'steps')).toBeUndefined();
  expect(initialPass(prior, changed, 'steps', false)).toBe('estimate');
  const next = mergedResult(prior, partial, 'steps', 'estimate', changed);
  expect(next.keptEstimate).toBe(false);
  expect(next.raw.choices[0]!.id).toBe(2);
  expect(next.raw.proved).toBe(1);
});

it('只补求解或只重估不丢另一侧的进度与目标', () => {
  const proof = mergedResult(row, partial, 'steps', 'proof', basis);
  expect(proof.raw.choices.find(c => c.id === 2)!.second).toBe(.49);
  const estimate = mergedResult(proof, raw, 'outcome', 'estimate', basis);
  expect(estimate).toMatchObject({ goal: 'steps', raw: { units: 128, nodes: 130, proofMs: 12, proved: 1 } });
});

it('按已有记录决定补算哪一项，切回原设置或调整调度不再重评', () => {
  const deeper = { ...basis, proofNodes: 500_000 };
  const updated = changedResult(row, deeper, 'outcome')!;
  expect(updated.pendingChange).toBe('proof');
  expect(initialPass(updated, deeper, 'outcome', false)).toBe('proof');
  expect(changedResult(updated, basis, 'outcome')?.pendingChange).toBeUndefined();
  expect(changedResult(row, { ...basis, proofNodes: 0 }, 'outcome')).toBe(row);
  expect(changedResult(row, initialBasis({ ...options, share: .75 }), 'outcome')).toBe(row);
  const later = { ...deeper, stepMs: 300 };
  const both = changedResult(updated, later, 'outcome')!;
  expect(initialPass(both, later, 'outcome', false)).toBe('both');
  const estimate = { ...basis, estimate: 'more' };
  const only = changedResult(both, estimate, 'outcome')!;
  expect(initialPass(only, estimate, 'outcome', false)).toBe('estimate');
  const withDraw = mergedResult(row, partial, 'outcome', 'proof', basis);
  expect(initialPass(changedResult(withDraw, estimate, 'steps'), estimate, 'steps', false)).toBe('both');
});

it('已证局面不用重复求胜负，未解出步数时仍能提高目标', () => {
  const finished = { ...row, raw: { ...raw, proved: 2, choices: raw.choices.map(c => ({ ...c, exact: true, low: 1, high: 1 })) } };
  const more = { ...basis, proofNodes: 500_000 };
  expect(changedResult(finished, more, 'outcome')).toBe(finished);
  const pending = changedResult(finished, more, 'steps')!;
  expect(pending.pendingChange).toBe('proof');
  expect(changedResult(pending, more, 'outcome')?.pendingChange).toBeUndefined();
  expect(initialPass(finished, basis, 'steps', false)).toBe('proof');
});

it('切预设前按已评步骤分别预告沿用、重估和补求解，不计入还没分析的步骤', () => {
  const solved = { ...row, raw: { ...raw, proved: 2, choices: raw.choices.map(c => ({ ...c, exact: true, low: 1, high: 1 })) } };
  const less = { ...row, basis: { ...basis, stepMs: 50 } };
  const rows = [undefined, solved, row, less, { ...less, raw: solved.raw }];
  const more = { ...options, proofNodes: 500_000, goal: 'outcome' as const };
  expect(reviewImpact(rows, more)).toEqual({ kept: 1, estimate: 1, proof: 1, both: 1 });
  expect(reviewImpact(rows, { ...more, proofNodes: 0 })).toEqual({ kept: 2, estimate: 2, proof: 0, both: 0 });
  expect(reviewImpact(rows, { ...options, goal: 'steps' })).toEqual({ kept: 1, estimate: 0, proof: 1, both: 2 });
  expect(row.pendingChange).toBeUndefined();
});

it('同模型调强度可以比较，直接预测、引导搜索和不同探索系数分开处理', () => {
  const method: RatingMethod = { engine: 'gnn', model: 'm', visits: 16, symmetric: false, exploration: 1 };
  expect(estimateSource({ ...method, visits: 64 })).toBe(estimateSource(method));
  expect(estimateSource({ ...method, exploration: 2 })).not.toBe(estimateSource(method));
  expect(estimateSource({ ...method, visits: 0 })).not.toBe(estimateSource(method));
});

it('排队、暂停与准备不扣计算时间，多次中断只记实际用时', () => {
  const ticket = enqueue(7, 100);
  expect(interrupt(ticket, 0, 130)).toBe(0);
  expect(interrupt(ticket, 180, 203)).toBe(23);
  expect(interrupt(ticket, 1000, 1030)).toBe(30);
  expect(initialTiming(ticket, 1200, 'both', .5, 120)).toEqual({
    interruptions: 2, interruptedMs: 53, waitMs: 1047, pass: 'both', share: .5, elapsedMs: 120,
  });
});

it('整批按剩余步数分配，单次建议有独立限时，零毫秒只用于固定计算量', () => {
  expect(budgetPreview('totalSec', { totalSec: 1 }, 5)).toContain('200ms');
  expect(budgetPreview('stepMs', { stepMs: 500 }, 5)).toContain('2.5s');
  const options: RatingOptions = { proofNodes: 1e5, stepMs: 0, totalMs: 30_000, share: 0,
    method: { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 16 } };
  expect(initialMs(options, 15_000, 10, true, 250)).toBe(250);
  expect(initialMs(options, 15_000, 10, false, 250)).toBe(1500);
  expect(initialMs(options, 0, 3, false, 250)).toBeGreaterThan(0);
  expect(initialMs({ ...options, totalMs: 0 }, 0, 1, true, 250)).toBe(0);
  expect(nextStep([1, 2, 4], 1)).toBe(1);
  expect(nextStep([1, 2, 4], 2)).toBe(2);
  expect(nextStep([1, 2, 4], 3)).toBe(4);
});
