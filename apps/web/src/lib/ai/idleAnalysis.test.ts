import { expect, it } from 'vitest';
import type { Assessment } from '@uttt/core';
import { rawAnalysis } from '../test/analysis';
import { nextProof, nextRecheck, processed, proofBalance, queueResult, recordProof, stableCheck, type Effort, type IdleRow } from './idleAnalysis';
import { phaseLabel, queueLabel, queueMeters, stepPhase, taskAction, taskControl } from './taskState';

const pending = () => [1, 2].map(id => ({ id, low: 0, high: 1, exact: false }));

it('队列全部结束才报告结果，初评空缺、复查稳定与追加上限分别显示', () => {
  const done = { total: 1, done: 1, stable: 0, capped: 0 };
  const stable = { ...done, done: 0, stable: 1 };
  expect(queueResult(undefined, { ...done, total: 0, done: 0 })).toBeUndefined();
  expect(queueResult(done, { ...done, done: 0 })).toBeUndefined();
  expect(queueResult(done, stable)).toBe('stable');
  expect(queueResult({ ...done, done: 0, capped: 1 }, stable)).toBe('capped');
  expect(queueResult(done, undefined)).toBe('complete');
  const partial = { total: 8, done: 2, stable: 1, capped: 3 };
  expect(processed(partial)).toBe(6);
  expect(queueResult(partial)).toBeUndefined();
});

it('自动深入的状态只随队列启停变化，分支内轮换步骤不改文案', () => {
  const raw = rawAnalysis(pending(), 16);
  const rows = [1, 2].map(step => ({ step, prefix: String(step), raw, visible: raw }));
  const method = { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 128 } as const;
  const ai = nextRecheck(rows, 1, method, 1000);
  const proof = (step: number) => nextProof(rows, step, 'steps', 1000);
  expect(proof(1).job?.row.step).not.toBe(proof(2).job?.row.step);
  expect(queueLabel(ai, proof(1))).toBe('AI 复查与求解');
  expect(queueLabel(ai, proof(2))).toBe(queueLabel(ai, proof(1)));
  expect(queueLabel(ai, proof(1), 1)).toBe('第 1 步 · 复查与求解');
  expect(queueLabel(undefined, proof(1))).toBe('精确求解');
  expect(queueLabel(ai)).toBe('AI 复查');
  expect(queueLabel()).toBe('');
  expect(queueMeters(ai, proof(1))).toEqual([
    { name: '复查', processed: 0, total: 2 }, { name: '求解', processed: 0, total: 2 },
  ]);
});

it('计算详情和任务按钮按同一个结束原因区分上限、稳定和达标，存在初评空缺时先补初评', () => {
  const q = { total: 1, done: 0, stable: 0, capped: 1 };
  expect(taskAction(false, true, queueResult(q)).id).toBe('adjust');
  expect(phaseLabel(stepPhase(q, false, false, false, () => 'queued'))).toBe('已达上限');
  expect(taskAction(true, true, queueResult(q)).id).toBe('initial');
  expect(taskAction(false, true, queueResult({ ...q, capped: 0, stable: 1 })).id).toBe('stable');
  expect(taskAction(false, false).id).toBe('complete');
  expect(taskAction(false, true).id).toBe('deepen');
  expect(taskControl(true, true)).toBe('retry');
  expect(taskControl(true)).toBe('resume');
  expect(taskControl(false)).toBe('pause');
});

it('续算优先本步实着，在各步间轮换，且不把分支反推当作直接证据', () => {
  const raw = rawAnalysis(pending());
  const entry: Assessment = { actual: raw.choices[1]!, grade: 'unrated', exact: false, brilliant: false, loss: null };
  const current: IdleRow = { step: 5, prefix: 'a', raw, visible: raw, entry };
  const last = { ...current, step: 12, prefix: 'b' };
  const choose = (limit = 0) => nextProof([current, last], 5, 'steps', limit);
  expect(choose().job?.candidate.id).toBe(2);
  const inferred = { ...raw.choices[1]!, low: .5, propagated: true };
  current.visible = { ...raw, choices: [inferred, raw.choices[0]!] };
  expect(choose().job?.candidate).toBe(raw.choices[1]);
  current.visible.choices[0] = { ...inferred, low: 1, exact: true, steps: 3 };
  expect(choose().job?.candidate.id).toBe(1);
  current.effort = { ms: 1_000, nodes: 1, features: 0, visits: new Map() };
  expect(choose().job?.row).toBe(last);
  last.effort = current.effort;
  expect(choose(1000).capped).toBe(2);
  expect(choose(1010).job?.ms).toBe(10);
});

it('求解与复查各自限时，深搜逐轮加倍，独立于已证结果，跳过直接预测和一步终局', () => {
  const raw = rawAnalysis(pending(), 32);
  const step = { step: 4, prefix: 'a', raw, visible: raw, effort: { ms: 5000, aiMs: 1500, nodes: 0, features: 0, visits: new Map() } };
  const method = { engine: 'gnn', model: 'test', symmetric: true, visits: 32, exploration: 1 } as const;
  expect(nextRecheck([step], 4, method, 5000).job).toMatchObject({ units: 64, ms: 3500 });
  expect(nextRecheck([step], 4, method, 1500)).toMatchObject({ capped: 1 });
  expect(nextRecheck([step], 4, { ...method, visits: 0 }, 5000).job).toBeUndefined();
  raw.units = 256;
  expect(nextRecheck([step], 4, method, 5000)).toMatchObject({ capped: 1 });
  const mcts = { engine: 'mcts', strategy: 'auto', iterations: 32768, weakIterations: 512 } as const;
  raw.units = 16_384;
  expect(nextRecheck([step], 4, { ...mcts, iterations: 4_608 }, 5000).job?.units).toBe(36_864);
  raw.units = 126_000;
  raw.choices[0]!.correction = { rates: [.5, 0, .5], estimate: .5, first: .5 };
  expect(nextRecheck([step], 4, mcts, 5000).job?.units).toBe(200_000);
  raw.units = 32;
  raw.proved = 2;
  raw.choices = raw.choices.map(c => ({ ...c, low: 0, high: 0, exact: true, steps: 4 }));
  expect(nextRecheck([step], 4, method, 5000).job?.units).toBe(64);
  for (const c of raw.choices) c.steps = 1;
  expect(nextRecheck([step], 4, method, 5000)).toMatchObject({ capped: 0, done: 1 });
});

it('已有保和着先查可能获胜的竞争者，再补齐其他候选和步数', () => {
  const draw = { id: 6, low: .5, high: .5, exact: true };
  const winning = { id: 1, low: 0, high: 1, exact: false };
  const raw = rawAnalysis([draw, { id: 2, low: 0, high: .5, exact: false }, winning,
    { id: 5, low: 0, high: 0, exact: true }]);
  const entry: Assessment = { actual: draw, grade: 'best', exact: false, brilliant: false, loss: 0 };
  const row: IdleRow = { step: 36, prefix: 'p', raw, visible: raw, entry };
  expect(nextProof([row], 36, 'steps', 0).job).toMatchObject({ candidate: winning, goal: 'outcome' });
  winning.high = .5;
  entry.exact = true;
  expect(nextProof([row], 36, 'outcome', 0).job?.candidate.id).toBe(2);
  for (const c of raw.choices) { c.high = c.low; c.exact = true; }
  expect(nextProof([row], 36, 'outcome', 0).done).toBe(1);
  expect(nextProof([row], 36, 'steps', 0).job).toBeDefined();
});

it('核实实着时，已知损失档位也要查清实着胜负和', () => {
  const actual = { id: 2, low: 0, high: .5, exact: false };
  const raw = rawAnalysis([{ id: 1, low: 1, high: 1, exact: true }, actual], 16);
  const entry: Assessment = { actual, exact: true, grade: 'blunder', brilliant: false, loss: { low: .5, high: 1 } };
  const row: IdleRow = { step: 6, prefix: 'k', raw, visible: raw, entry };
  expect(nextProof([row], 6, 'steps', 0).job?.candidate).toBe(actual);
});

it('AI 优先解除复查分歧，连续稳定后停算，换实着后仍能深入', () => {
  const actual = { id: 4, low: 0, high: 1, exact: false, estimate: .42, first: .41, second: .43 };
  const ai = { leader: 4, grade: 'best', loss: 0, unstable: false } as const;
  const entry: Assessment = { actual, ai, best: actual, exact: false, grade: 'unrated', brilliant: false, loss: null };
  const raw = rawAnalysis([actual, { ...actual, id: 2 }], 16);
  const first: IdleRow = { step: 1, prefix: '', raw, visible: raw, entry: { ...entry, ai: { ...ai, unstable: true } } };
  const second: IdleRow = { step: 2, prefix: '2', raw, visible: raw, entry };
  const method = { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 16 } as const;
  expect(nextRecheck([first, second], 0, method, 5000).job?.row).toBe(first);
  expect(stableCheck(entry, { ...entry, best: { ...actual, id: 2 } }, raw, raw)).toBe(true);
  expect(stableCheck(entry, { ...entry, ai: { ...ai, leader: 2 } }, raw, raw)).toBe(false);
  expect(stableCheck(entry, { ...entry, critical: true }, raw, raw)).toBe(false);
  second.effort = { stable: 2, checkedId: 4, ms: 0, nodes: 0, features: 0, visits: new Map() };
  expect(nextRecheck([second], 0, method, 5000).stable).toBe(1);
  second.effort.checkedId = 2;
  expect(nextRecheck([second], 0, method, 5000).job).toBeDefined();
  const checked: IdleRow = { ...second, effort: undefined, entry: { ...entry, ai: { ...ai, checks: [0, 0] } } };
  expect(nextRecheck([checked], 0, method, 5000).done).toBe(1);
  checked.entry!.critical = true;
  expect(nextRecheck([checked], 0, method, 5000).job).toBeDefined();
});

it('跳过已证的末段，从最后一个未解步骤往前推进，连续无进展会让位', () => {
  const raw = rawAnalysis([{ id: 2, low: 0, high: 1, exact: false }]);
  const last = { ...raw, choices: [{ id: 4, low: 1, high: 1, exact: true, steps: 1 }], proved: 1 };
  const effort: Effort = { ms: 0, nodes: 0, features: 0, visits: new Map() };
  const rows = [{ step: 26, prefix: 'a', raw, visible: raw }, { step: 27, prefix: 'b', raw, visible: raw, effort },
    { step: 60, prefix: 'c', raw: last, visible: last }];
  const select = () => nextProof(rows, 60, 'steps', 0).job?.row.step;
  expect(select()).toBe(27);
  for (let n = 0; n < 10; n++) recordProof(effort, { nodes: 8, bounds: [undefined, undefined, [0, 1]] }, false, 40);
  expect(select()).toBe(26);
});

it('按实耗平衡求解与复查，优先给求解约四分之三的时间', () => {
  let ms = 0, balance = 20, solve = 0;
  while (ms < 10_000) {
    const ai = balance <= 0, cost = ai ? 3 : 40;
    balance = proofBalance(balance, ai, cost);
    ms += cost;
    if (!ai) solve += cost;
  }
  expect(solve / ms).toBeCloseTo(.75, 2);
});
