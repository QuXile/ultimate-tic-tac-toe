import { expect, it } from 'vitest';
import type { Assessment, RatingAnalysis } from '@uttt/core';
import { checkedRating, distanceGoal, idleAI, idleGoal, ratingTime } from './ratingSettings';
import { nextProof, nextRecheck, proofBalance, recordProof, stableCheck, type Effort, type IdleRow } from './idleAnalysis';

it('续算优先本步实着，在各步间轮换，且不把分支反推当作直接证据', () => {
  const raw: RatingAnalysis = { choices: [1, 2].map(id => ({ id, low: 0, high: 1, exact: false })),
    proved: 0, elapsedMs: 0, nodes: 0, units: 0, weakUnits: 0 };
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

it('求解与复查各自限时，深搜逐轮加倍，跳过直接预测和已经解出的局面', () => {
  const raw: RatingAnalysis = { choices: [1, 2].map(id => ({ id, low: 0, high: 1, exact: false })),
    proved: 0, elapsedMs: 200, nodes: 0, units: 32, weakUnits: 0 };
  const step = { step: 4, prefix: 'a', raw, visible: raw, effort: { ms: 5000, aiMs: 1500, nodes: 0, features: 0, visits: new Map() } };
  const method = { engine: 'gnn', model: 'test', symmetric: true, visits: 32, exploration: 1 } as const;
  expect(nextRecheck([step], 4, method, 8, 5000, true).job).toMatchObject({ units: 64, ms: 3500 });
  expect(nextRecheck([step], 4, method, 8, 1500, true)).toMatchObject({ capped: 1 });
  expect(nextRecheck([step], 4, { ...method, visits: 0 }, 8, 5000, true).job).toBeUndefined();
  raw.units = 256;
  expect(nextRecheck([step], 4, method, 8, 5000, true)).toMatchObject({ capped: 1 });
  const mcts = { engine: 'mcts', strategy: 'auto', iterations: 32768, weakIterations: 512 } as const;
  raw.units = 16_384;
  expect(nextRecheck([step], 4, { ...mcts, iterations: 4_608 }, 8, 5000, true).job?.units).toBe(36_864);
  raw.units = 126_000;
  raw.choices[0]!.correction = { rates: [.5, 0, .5], estimate: .5, first: .5 };
  expect(nextRecheck([step], 4, mcts, 8, 5000, true).job?.units).toBe(200_000);
  raw.proved = 2;
  expect(nextRecheck([step], 4, method, 8, 5000, true)).toMatchObject({ capped: 0, done: 1 });
});

it('已有保和着先查可能获胜的竞争者，排除后评级优先即可停止，步数仍可单独补证', () => {
  const draw = { id: 6, low: .5, high: .5, exact: true };
  const winning = { id: 1, low: 0, high: 1, exact: false };
  const raw: RatingAnalysis = { choices: [draw, { id: 2, low: 0, high: .5, exact: false }, winning,
    { id: 5, low: 0, high: 0, exact: true }], proved: 2, elapsedMs: 200, nodes: 0, units: 0, weakUnits: 0 };
  const entry: Assessment = { actual: draw, grade: 'best', exact: false, brilliant: false, loss: 0 };
  const row: IdleRow = { step: 36, prefix: 'p', raw, visible: raw, entry };
  expect(nextProof([row], 36, 'rating', 0).job).toMatchObject({ candidate: winning, goal: 'outcome' });
  winning.high = .5;
  entry.exact = true;
  expect(nextProof([row], 36, 'rating', 0).done).toBe(1);
  expect(nextProof([row], 36, 'steps', 0).job).toBeDefined();
});

it('AI 优先解除复查分歧，连续稳定后停算，换实着或关闭稳定判断仍能深入', () => {
  const actual = { id: 4, low: 0, high: 1, exact: false, estimate: .42, first: .41, second: .43 };
  const entry: Assessment = { actual, best: actual, exact: false, grade: 'best', brilliant: false, loss: 0 };
  const raw: RatingAnalysis = { choices: [actual, { ...actual, id: 2 }], units: 16, weakUnits: 0, proved: 0, nodes: 0, elapsedMs: 5 };
  const first: IdleRow = { step: 1, prefix: '', raw, visible: raw, entry: { ...entry, grade: 'unrated', reason: 'unstable' } };
  const second: IdleRow = { step: 2, prefix: '2', raw, visible: raw, entry };
  const method = { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 16 } as const;
  expect(nextRecheck([first, second], 0, method, 8, 5000, true).job?.row).toBe(first);
  expect(stableCheck(entry, entry)).toBe(true);
  expect(stableCheck(entry, { ...entry, best: { ...actual, id: 2 } })).toBe(false);
  second.effort = { stable: 2, checkedId: 4, ms: 0, nodes: 0, features: 0, visits: new Map() };
  expect(nextRecheck([second], 0, method, 8, 5000, true).stable).toBe(1);
  expect(nextRecheck([second], 0, method, 8, 5000, false).job).toBeDefined();
  second.effort.checkedId = 2;
  expect(nextRecheck([second], 0, method, 8, 5000, true).job).toBeDefined();
});

it('跳过已证的末段，从最后一个未解步骤往前推进，连续无进展会让位', () => {
  const raw: RatingAnalysis = { choices: [{ id: 2, low: 0, high: 1, exact: false }],
    proved: 0, nodes: 0, units: 0, weakUnits: 0, elapsedMs: 0 };
  const last = { ...raw, choices: [{ id: 4, low: 1, high: 1, exact: true, steps: 1 }], proved: 1 };
  const effort: Effort = { ms: 0, nodes: 0, features: 0, visits: new Map() };
  const rows = [{ step: 26, prefix: 'a', raw, visible: raw }, { step: 27, prefix: 'b', raw, visible: raw, effort },
    { step: 60, prefix: 'c', raw: last, visible: last }];
  const select = () => nextProof(rows, 60, 'steps', 0).job?.row.step;
  expect(select()).toBe(27);
  for (let n = 0; n < 10; n++) recordProof(effort, { nodes: 8, bounds: [undefined, undefined, [0, 1]] }, false, 40);
  expect(select()).toBe(26);
});

it('用时预设不覆盖任务和目标，续算可独立补证，直接预测保留深搜偏好但不派发任务', () => {
  expect(ratingTime.map(x => x.key)).toEqual(['limit', 'stepMs', 'totalSec', 'proofNodes']);
  const { values } = checkedRating({ prove: false, idleProof: true, idleGoal: 'full', goal: 'outcome',
    engine: 'gnn', mode: 'value', idleAI: true });
  expect(distanceGoal(values)).toBe('full');
  expect(idleGoal({ ...values, idleGoal: 'follow' })).toBe('outcome');
  expect(idleAI(values)).toBe(false);
  expect(idleAI({ ...values, mode: 'puct' })).toBe(true);
});

it('按实耗平衡长短不同的任务，考虑上一轮超出的时间', () => {
  for (const [mode, share] of [['ai', .25], ['balanced', .5], ['proof', .75]] as const) {
    let ms = 0, balance = 20, solve = 0;
    while (ms < 10_000) {
      const ai = balance <= 0, cost = ai ? 3 : 40;
      balance = proofBalance(balance, ai, cost, mode);
      ms += cost;
      if (!ai) solve += cost;
    }
    expect(solve / ms).toBeCloseTo(share, 2);
  }
});
