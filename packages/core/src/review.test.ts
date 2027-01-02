import { expect, it, onTestFinished, vi } from 'vitest';
import { moveOf } from './engine';
import { createRng } from './rng';
import { PROOF_FEATURES, proofFeatures } from './mechanics/kernel';
import { ANY_OPENING } from './mechanics/opening';
import { presetSettings } from './presets';
import { gameRule } from './rules';
import { estimateMoves, prove, ratingIds } from './ai/review';
import { calibrateMcts, calibrationFor } from './ai/calibration';
import { lossBounds, projectAnalysis, proofReached, refineAnalysis, retainProofs, assessMove, assessMoves, combineRatings, propagateProofs, type Estimates, type Proof } from './review';

function replay(moves: number[], preset = 'standard-default') {
  const root = gameRule.create({ ...presetSettings(preset), ...ANY_OPENING });
  return moves.reduce((s, id) => gameRule.apply(s, s.grid, moveOf(id, 9)), root);
}

const policy = { reversal: .10, tolerance: .06 };
const empty: Estimates = { values: [], units: 0, weakUnits: 0 };

function step(bounds: Proof['bounds'], estimates: number[] = []) {
  const values = estimates.map(estimate => ({ estimate, first: estimate, second: estimate }));
  const analysis = combineRatings(bounds.map((_, id) => id), { bounds, nodes: 1 }, { ...empty, values }, 0);
  const choices = assessMoves(analysis, policy);
  return { analysis, choices, ...choices.find(c => c.actual.id === 0)! };
}

it('反推取对手所有应手的最优结果，只更新本分支的连续实着，保留原始估分和其他落点', () => {
  const a = step([[0,1],[.5,.5,8]], [.1]);
  const b = step([[0,1],[0,0,7]], [.9]);
  const c = step([[0,1],[1,1,3]], [.2]);
  const [first, second] = propagateProofs([a,b,c], policy);
  expect(second).toMatchObject({ grade: 'equal', exact: true, loss: null, analysis: { proved: 2 },
    actual: { id: 0, propagated: true, score: 0, steps: { lower: 2, upper: 4 }, estimate: .9 } });
  expect(first).toMatchObject({ grade: 'best', exact: true, loss: 0, actual: { score: 1, estimate: .1 } });
  expect(first!.choices[0]!.actual).toBe(first!.actual);
  expect(first!.choices[1]).toMatchObject({ grade: 'blunder', actual: { score: .5, steps: 8 } });
  expect(a.actual.score).toBe(.1);
  expect(b.actual.exact).toBe(false);
  expect(propagateProofs([a,b,undefined,c], policy)[0]).toBe(a);
});

it('对方至少和只能推出本方至多和，已有界限相交后才可证明；再低的估分也不是证明', () => {
  const open = step([[0,1]], [.8]);
  const replies = step([[.5,.5],[0,1]], [.5,0]);
  const [partial] = propagateProofs([open,replies], policy);
  expect(partial!.actual).toMatchObject({ exact: false, low: 0, high: .5, score: .5, estimate: .8 });
  const [draw] = propagateProofs([step([[.5,1]]),replies], policy);
  expect(draw!.actual).toMatchObject({ exact: true, score: .5 });
  const [canHold] = propagateProofs([open,step([[0,.5],[0,0]])], policy);
  expect(canHold!.actual).toMatchObject({ exact: false, low: .5, high: 1 });
  const uncertain = step([[0,0],[0,1]], [0,0]);
  expect(uncertain.choices[0]!.actual.id).toBe(1);
  expect(propagateProofs([open,uncertain], policy)[0]).toBe(open);
});

it('反推可为已证实着补步数，胜快负慢且计入本手，未知的应手不能当作实战续着', () => {
  const win = step([[1,1]]), loss = step([[0,0],[0,0,6]]);
  const [a, b] = propagateProofs([win, loss, step([[1,1,5],[1,1,3],[0,.5]])], policy);
  expect(b).toMatchObject({ actual: { steps: 4, propagated: true }, analysis: { proved: 2 } });
  expect(a).toMatchObject({ actual: { steps: 7 }, analysis: { proved: 1 } });
  expect(loss.actual.steps).toBeUndefined();
  expect(propagateProofs([loss, step([[1,1,3],[0,1]])], policy)[0]!.actual.steps).toEqual({ lower: 2, upper: 4 });
  expect(propagateProofs([loss, step([[1,1,3],[0,1]])], { ...policy, distances: false })[0]).toBe(loss);
  expect(propagateProofs([loss, step([[0,1],[1,1,1]])], policy)[0]!.actual.steps).toBe(2);
});

it('反推区分等长保和、已证不等长和尚未算出，重评仍保留已有证明', () => {
  const draw = step([[.5,.5]]);
  const after = (bounds: Proof['bounds']) => propagateProofs([draw, step(bounds)], policy)[0]!;
  expect(after([[.5,.5,2],[.5,.5,2],[0,0]]).actual.steps).toBe(3);
  expect(after([[.5,.5,2],[0,.5]]).actual.steps).toEqual({ draws: [3], complete: false });
  const varied = after([[.5,.5,2],[.5,.5,4],[0,.5]]);
  expect(varied.actual.steps).toEqual({ draws: [3,5], complete: false });
  const full = after([[.5,.5,{ draws: [2,4,8], complete: true }]]);
  expect(full.actual.steps).toEqual({ draws: [3,5,9], complete: true });
  expect(projectAnalysis(full.analysis, false, false).choices[0]!.steps).toBeUndefined();
  expect(retainProofs(varied.analysis, full.analysis).choices[0]!.steps).toEqual(full.actual.steps);
  expect(() => retainProofs(varied.analysis, step([[.5,.5,3]]).analysis)).toThrow('矛盾');
});

it('最优角标保留全部并列，只有能区分步数的胜着或全败时最长的抵抗才标记', () => {
  const marked = (bounds: Proof['bounds']) => step(bounds).choices.filter(c => c.tempo).map(c => [c.actual.id, c.tempo]);
  expect(marked([[1,1,5],[1,1,3],[1,1,3],[0,.5]])).toEqual([[1,'fastest'],[2,'fastest']]);
  expect(marked([[0,0,7],[0,0,3],[0,0,7]])).toEqual([[0,'longest'],[2,'longest']]);
  expect(marked([[1,1,3],[1,1,5],[0,1]])).toEqual([]);
  expect(marked([[0,0,2],[0,0,4],[0,0]])).toEqual([]);
  expect(marked([[1,1,3],[1,1,3]])).toEqual([]);
  expect(marked([[.5,.5,3],[.5,.5,5]])).toEqual([]);
  const a = { lower: 3, upper: 5 }, b = { lower: 7, upper: 9 };
  expect(marked([[1,1,a],[1,1,b],[1,1,11],[0,0]])).toEqual([[0,'fastest']]);
  expect(marked([[0,0,a],[0,0,b]])).toEqual([[1,'longest']]);
  expect(marked([[1,1,a],[1,1,5]])).toEqual([]);
  expect(marked([[0,0,b],[0,0,9]])).toEqual([]);
  expect(retainProofs(step([[1,1,a]]).analysis, step([[1,1,{lower:5, upper:0}]]).analysis).choices[0]!.steps).toBe(5);
});

it('同一父局面可以有两个胜着，剩余落点保和，截断不伪造终局', () => {
  const s = replay([40,42,60,56,26,80,74,21,30,28,9,0,1,12,32,52,70,68,50,49,43,67,37,10,13,66,27,3,31,54,4,55,11,19,17,72,5,45,2]);
  const ids = ratingIds(s);
  const partial = combineRatings(ids, prove(s, 1), empty, 0);
  expect(assessMove(partial, 23, policy)).toMatchObject({ exact: false, grade: 'unrated', loss: null });
  const result = combineRatings(ids, prove(s, 2_000_000, 0, 'full'), empty, 0);
  const outcome = prove(s, 2_000_000, 0, 'outcome');
  expect(outcome.nodes).toBeLessThan(result.nodes);
  for (const c of result.choices) expect(outcome.bounds[c.id]).toEqual([c.score, c.score, undefined]);
  expect(result.proved).toBe(6);
  expect(result.choices.filter(c => c.score === 1).map(c => [c.id, c.steps])).toEqual([[18, 3], [23, 5]]);
  expect(result.choices.find(c => c.id === 20)).toMatchObject({ exact: true, steps: { draws: [8,9,10,11,12,13,14,15,16,17,18,19], complete: true } });
  const normal = prove(s, 2_000_000);
  expect(normal.nodes).toBeLessThan(result.nodes);
  const sample = normal.bounds[20]?.[2];
  expect(sample).toMatchObject({ draws: expect.arrayContaining([expect.any(Number)]), complete: false });
  let row = combineRatings(ids, normal, empty, 0);
  const target = () => row.choices.find(c => c.id === 20)!;
  expect(proofReached(target(), 'steps')).toBe(true);
  expect(proofReached(target(), 'full')).toBe(false);
  let trail: Uint8Array | undefined;
  for (let i = 0; i < 30 && !proofReached(target(), 'full'); i++) {
    const result = prove(s, 4096, 0, 'full', { ...target(), trail });
    trail = result.trail;
    row = refineAnalysis(row, result);
  }
  expect(target().steps).toEqual(result.choices.find(c => c.id === 20)!.steps);
  expect(assessMove(result, 23, policy)).toMatchObject({ exact: true, grade: 'best', loss: 0 });
  expect(assessMove(result, 20, policy)).toMatchObject({ exact: true, grade: 'blunder', loss: .5 });
});

it.each([
  // 六宫五格保和。宫内余下 3、7、8，第三格能让双方封宫，先手填完 7、8 也必封宫。
  { id: 49, min: 10, max: 27, moves: [36,8,77,46,16,69,58,43,71,79,65,18,2,21,31,37,15,59,50,48,27,6,55,17,76,40,68,45,0,5,53,75,35,74,24,56,23] },
  // 一宫六格保和。先走指向开放宫的格，可以找到填完剩余 25 格的路线。
  { id: 5, min: 8, max: 26, moves: [30,32,45,8,80,74,22,41,49,40,39,35,79,63,2,19,12,29,18,6,58,42,61,70,67,38,20,24,56,25,65,26,78,55,10,14,46,9,0] }
])('查全保和步数，含本手从 $min 到 $max 手', ({ id, min, max, moves }) => {
  const seed = { id, low: .5, high: .5, steps: undefined };
  const result = prove(replay(moves), 6_000_000, 0, 'full', seed);
  const draws = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  expect(result.bounds[id]).toEqual([.5, .5, { draws, complete: true }]);
});

it('宫内计分在最后一条应手中断时保留界限，交替续算可在无置换表时求出相同步数', () => {
  const s = replay([19,14,48,35,80,76,40,44,78,58,42,62,79,71,72,4,38,22,39,31,41,47,18,8,75,33,57,30,27,0,1,9,3,34,63,7,70,66,28,17,74,26,73,12,29,21,32,53,77,45,5,50,46,10,15,55,16,64,13,36,6,54,2,20,25,67,43], 'scoring-default');
  const ids = ratingIds(s);
  for (const nodes of [1, 100, 256, 508, 800]) {
    const [low, high, d] = prove(s, nodes).bounds[65]!;
    expect(low <= 1 && high === 1).toBe(true);
    if (typeof d === 'number') expect(d).toBe(11);
    else if (d && 'lower' in d) expect(d.lower <= 11 && (!d.upper || d.upper >= 11)).toBe(true);
  }
  const values: Estimates['values'] = [];
  values[65] = { rates: [.1,.2,.7], estimate: .2 };
  let a = combineRatings(ids, undefined, { ...empty, values }, 0);
  const trails: (Uint8Array | undefined)[] = [];
  for (let i = 0; i < 30 && !a.choices.every(c => proofReached(c, 'steps')); ++i) {
    for (const c of a.choices) if (!proofReached(c, 'steps')) {
      const result = prove(s, 36, 0, 'steps', { ...c, trail: trails[c.id] });
      trails[c.id] = result.trail;
      a = refineAnalysis(a, result);
    }
  }
  expect(a.choices.map(c => [c.id, c.score, c.steps])).toEqual([[65,1,11],[68,1,11],[69,1,14]]);
  expect(a.choices[0]!.rates).toBe(values[65]!.rates);
  expect(refineAnalysis(a, { bounds: [], nodes: 1 })).toBe(a);
});

it('步数包含所选着法，达到步数上限即结算，保和路线等长时才报必和步数', () => {
  const root = gameRule.create({ ...presetSettings('standard-default'), cols: 2, rows: 2, limit: 8 });
  const s = [7, 14, 11, 15, 1, 6].reduce((state, id) => gameRule.apply(state, state.grid, moveOf(id, 4)), root);
  expect(prove(s, 100).bounds[8]).toEqual([.5, .5, 2]);
});

it('连线争宫要区分提前连宫、填满比宫和保和，胜方也可能在对方的回合结束时获胜', () => {
  const s = replay([55,15,58,41,47,25,69,56,21,28,10,13,44,78,62,72,2,23,48,30,27,4,39,35,77,53,75,31,40,36,3,33,61,64,9,6,54,7,66,32,45,8,73,17,79,65,24,60,59,46,16,63,5,52,70,68,50,49,42,57,29,18,0,1,12,34,71,74,20,26,76,38,19,14,51], 'standard-lead');
  // 逐着展开最后六手。22 能提前连宫，11 和 43 只能在填满后比宫数取胜。
  const ids = ratingIds(s);
  const { bounds } = prove(s, 4096);
  expect(ids.map(id => [id, ...bounds[id]!])).toEqual([
    [11,1,1,6], [22,1,1,5], [37,.5,.5,6], [43,1,1,6], [67,.5,.5,6], [80,0,0,6],
  ]);
});

it('宫内、宫间同一棋谱的结算不同，切换规则后不复用原证明', () => {
  const path = [66,28,15,57,27,8,74,24,59,50,47,20,25,70,64,16,69,61,67,42,55,9,3,29,23,49,41,53,73,12,32,52,68,48,31,40,44,80,75,35,72,5,45,2,26,79,71,78,62,77,46,10,13,43,63,1,14,51,54,0,7,65,19,17,76,39,33,60,56,22,37,11];
  const solve = (preset: string) => {
    const { bounds } = prove(replay(path, preset), 8192, 0, 'full', undefined, true);
    return [bounds[18], bounds[21]];
  };
  expect(solve('scoring-default')).toEqual([[0, 0, 7], [0, 0, 3]]);
  expect(solve('scoring-cross-balanced')).toEqual([[0, 0, 8], [1, 1, 3]]);
});

it('大盘剩 32 个空格时开启置换表，换了起始占位要重新证明', () => {
  const settings = { ...presetSettings('scoring-default'), ...ANY_OPENING, cols: 4, rows: 3, k: 3, unavailable: 'free' } as const;
  const position = (seed: number) => {
    const rng = createRng(seed);
    let s = gameRule.create(settings);
    while (s.ply < 130) {
      const moves = gameRule.legal(s, s.grid);
      s = gameRule.apply(s, s.grid, moves[rng.int(moves.length)]!);
      if (s.ply === 111 || s.ply === 112)
        expect(!!(proofFeatures(s, 4096) & PROOF_FEATURES.table)).toBe(s.ply === 112);
    }
    return s;
  };
  // 两盘的开放宫与指引相同，剩余 14 手。前一盘必负，后一盘必胜。
  const a = position(53), b = position(55);
  expect([a.open, a.nextBoard]).toEqual([b.open, b.nextBoard]);
  const exact = [a, b].map(s => prove(s, 4095, 0, 'full').bounds);
  for (const [i, s] of [a, b, a].entries()) {
    const first = prove(s, 4096, 0, 'full', undefined, true);
    const next = prove(s, 4096, 0, 'full', undefined, true);
    expect(first.features).toBe(proofFeatures(s, 4096));
    expect(first.bounds).toEqual(exact[i % 2]);
    expect(next.bounds).toEqual(first.bounds);
    expect(next.nodes).toBeLessThan(first.nodes);
  }
});

it('宫间试采 414，后手两处都拿四分，结局却相反', () => {
  const s = replay([22,42,54,6,56,24,55,17,78,62,72,8,73,9,2,18,0,1,11,19,15,60,61,63,7,69,57,27,3,33,58,36,4,44,80,74,26,76,37,10,16,71,79,64,13,40,43,67,38,20,23,51,59,49,41,47,21,31,39,29,25], 'scoring-cross-balanced');
  const a = combineRatings(ratingIds(s), prove(s, 2_000_000), empty, 0);
  expect(assessMove(a, 65, policy)).toMatchObject({ grade: 'best', exact: true, actual: { score: 1, steps: 1 } });
  expect(assessMove(a, 66, policy)).toMatchObject({ grade: 'blunder', exact: true, loss: 1, actual: { steps: 14 } });
});

it('未开启求解，估算一开始就超时，仍保留全部一步终局', async () => {
  const settings = { ...presetSettings('standard-default'), cols: 2, rows: 2, limit: 1 };
  const root = gameRule.create(settings);
  const method = { engine: 'mcts', strategy: 'auto', iterations: 256, weakIterations: 32 } as const;
  const estimates = await estimateMoves(root, settings, method, .001);
  const result = combineRatings(ratingIds(root), undefined, estimates, 1);
  expect(result).toMatchObject({ estimateStop: 'time', proved: 16, nodes: 0, units: 0, timedOut: true });
  expect(result.choices.every(c => c.steps === 1 && c.score === .5 && !c.rates)).toBe(true);
});

it('同轮 AI 估分按原始损失分五档，微小差异保留，临界点归入较重一档', () => {
  const scores = [1, 1, .99999, .98, .95001, .95, .90001, .9, .80001, .8];
  const row = step(scores.map(() => [0, 1]), scores);
  expect(row.choices.map(c => c.ai?.grade)).toEqual([
    'best', 'best', 'good', 'good', 'good', 'inaccuracy', 'inaccuracy', 'mistake', 'mistake', 'blunder',
  ]);
});

it('关键着须在估分和两次复核中均领先所有对手至少 10 分，不受求解排序影响', () => {
  const score = (estimate: number) => ({ estimate, first: estimate, second: estimate });
  const values = [score(.6), score(.5), score(.2)];
  const raw = combineRatings([0,1,2], undefined, { ...empty, units: 128, values }, 0);
  const critical = (analysis: typeof raw) => assessMoves(analysis, policy).filter(c => c.critical).map(c => c.actual.id);
  expect(critical(raw)).toEqual([0]);
  const proved = refineAnalysis(raw, { bounds: [[0,0],[.5,.5],[1,1]], nodes: 42 });
  expect(critical(proved)).toEqual([0]);
  expect(assessMove(proved, 0, policy)).toMatchObject({
    ai: { grade: 'best', loss: 0 }, grade: 'blunder', critical: true, brilliant: false,
  });
  for (const other of [score(.6), score(.501), { estimate: .4, first: .51, second: .29 },
    { estimate: .4, first: .29, second: .51 }, { estimate: .2, first: .2 }, { estimate: .2 }, {}]) {
    const changed = combineRatings([0,1,2], undefined, { ...empty, units: 128, values: [score(.6), score(.5), other] }, 0);
    expect(critical(changed)).toEqual([]);
  }
  expect(critical({ ...raw, equivalent: true })).toEqual([]);
  expect(critical({ ...raw, choices: raw.choices.slice(0, 1) })).toEqual([]);
  // 直接预测时，立即终局也会填充相同的两次读数。
  expect(critical(combineRatings([0,1], undefined, { ...empty, values: [score(1), score(0)] }, 0))).toEqual([]);
});

it('妙手需要两次复查都明显反超初看首选，摇摆、并列和缺少对照均不算', () => {
  const rated = (weak: number | undefined, first: number, second: number, id = 0) => {
    const values = [
      { weak, first, second, estimate: (first + second) / 2 },
      { weak: .7, first: .5, second: .5, estimate: .5 },
    ];
    return assessMove(combineRatings([0, 1], undefined, { ...empty, units: 32, values }, 0), id, policy);
  };
  expect(rated(.3, .7, .8)).toMatchObject({ ai: { grade: 'best' }, brilliant: true, critical: false, exact: false });
  expect(rated(.3, .52, .9)).toMatchObject({ ai: { grade: 'best' }, brilliant: false, critical: false });
  expect(rated(undefined, .7, .8)).toMatchObject({ critical: true, brilliant: false });
  expect(rated(.3, .5, .5).ai).toBeUndefined();
  expect(rated(.3, .6, .9, 1)).toMatchObject({ grade: 'unrated', ai: { unstable: true, grade: 'blunder' } });
  expect(rated(.3, .35, .9)).toMatchObject({ grade: 'unrated', ai: { unstable: true }, loss: null, brilliant: false });
});

it('反超基准首选后仍须领先其他候选至少 10 分，四组模拟还须有三组支持反转且复查量足够', () => {
  const rated = (next: number, impressions: number[], units = 384) => {
    const scores = (value: number) => ({ estimate: value, first: value, second: value });
    const values = [
      { ...scores(.7), weak: .5, impressions: [.5, .5, .5, .5] },
      { ...scores(.4), weak: .6, impressions },
      { ...scores(next), weak: .4, impressions: [.4, .4, .4, .4] },
    ];
    return assessMove(combineRatings([0,1,2], undefined, { units, weakUnits: 128, values }, 0), 0, policy);
  };
  const consistent = [.6, .6, .6, .6];
  expect(rated(.6, consistent)).toMatchObject({ brilliant: true, critical: false });
  expect(rated(.61, consistent)).toMatchObject({ brilliant: false, critical: false });
  expect(rated(.6, [.9, .5, .5, .5])).toMatchObject({ brilliant: false, critical: true });
  expect(rated(.6, [.6, .6, .6])).toMatchObject({ brilliant: false, critical: true });
  expect(rated(.6, consistent, 382)).toMatchObject({ brilliant: false, critical: true });
});

it('陷阱初看距第一至多 5 分，同一 AI 首选须两次领先至少 10 分，不改求解或失误分档', () => {
  const score = (weak: number, estimate: number, first = estimate) => ({ weak, estimate, first, second: estimate });
  const leader = score(.6, .7), near = score(.55, .6);
  const rate = (values: Estimates['values'], units = 64) =>
    combineRatings(values.map((_, i) => i), undefined, { ...empty, units, values }, 0);
  const raw = rate([leader, near, score(.6, .4), score(.5499, .4)]);
  const proved = refineAnalysis(raw, { bounds: [[0,0],[1,1]], nodes: 1 });
  expect(assessMove(proved, 1, policy)).toMatchObject({ trap: true, ai: { grade: 'mistake' }, grade: 'best', loss: 0 });
  expect(assessMove(proved, 2, policy)).toMatchObject({ trap: true, ai: { grade: 'blunder' } });
  expect(assessMove(proved, 3, policy).trap).toBe(false);
  const trap = (values: Estimates['values'], units?: number) => assessMove(rate(values, units), 1, policy).trap;
  expect(trap([leader, near], 0)).toBe(false);
  expect(trap([leader, near, { ...near, weak: undefined }])).toBe(false);
  expect(trap([leader, near, { ...near, second: undefined }])).toBe(false);
  expect(trap([score(.8, .5), score(.75, .45)])).toBe(false);
  expect(trap([leader, score(.6, .5, .6)])).toBe(false); // 两次都落后，但分差波动过大
  expect(trap([score(.6, .7, .69), near, score(.5, .69, .7)])).toBe(false); // 两次首选不同
  // 本着两轮都落后 20 分，最终首选自身却从落后 7 分变为第一。
  const shaky = assessMoves(rate([score(.6, .7, .62), score(.6, .5, .49), score(.5, .69)]), policy);
  expect(shaky[0]!.ai?.unstable).toBe(true);
  expect(shaky[2]).toMatchObject({ ai: { unstable: false, grade: 'blunder' }, trap: false });
});

it('陷阱不能由单次初看异常拉高均值，四组模拟与复核量须足够', () => {
  const rated = (impressions: number[], units = 384, rival = [.6,.6,.6,.6]) => {
    const values = [
      { weak: .6, impressions: [.6,.6,.6,.6], first: .7, second: .7, estimate: .7 },
      { weak: .6, impressions, first: .5, second: .5, estimate: .5 },
      { weak: .6, impressions: rival, first: .6, second: .6, estimate: .6 },
    ];
    return assessMove(combineRatings([0,1,2], undefined, { units, weakUnits: 128, values }, 0), 1, policy).trap;
  };
  expect(rated([.6,.6,.7,.5])).toBe(true);
  expect(rated([.6,.6,.6,.6], 384, [.7,.5,.7,.5])).toBe(false); // 另有一着在两组初看中领先
  expect(rated([.5,.5,.5,.9])).toBe(false);
  expect(rated([.6,.6,.6])).toBe(false);
  expect(rated([.6,.6,.6,.6], 382)).toBe(false);
});

it('限时只够初看时可暂选，不能计分、判妙手或推翻已证结果', () => {
  const values = [{ weak: .9, impressions: [.9] }, { weak: .2, impressions: [.2] }];
  const estimates = { ...empty, values, weakUnits: 16 };
  const draft = assessMoves(combineRatings([1, 0], undefined, estimates, 0), policy);
  expect(draft[0]?.actual.id).toBe(0);
  expect(draft.every(c => c.reason === 'shallow' && c.loss === null)).toBe(true);
  const proof = { bounds: [[0, 0], [1, 1]] as [number, number][], nodes: 42 };
  expect(assessMoves(combineRatings([1, 0], proof, estimates, 0), policy)[0]).toMatchObject({
    actual: { id: 1 }, grade: 'best', exact: true, brilliant: false,
  });
});

it('直接预测没有复查，不能用已证和棋的分值惩罚未解着法', () => {
  const values = [{ estimate: .33 }, { estimate: .26 }];
  const analyze = (bounds: [number, number][]) => assessMove(
    combineRatings([0, 1], { bounds, nodes: 100 }, { ...empty, values }, 0), 1, policy);
  expect(analyze([[.5,.5],[0,1]])).toMatchObject({ grade: 'unrated', exact: false, ai: { grade: 'inaccuracy' } });
  expect(analyze([[.5,.5],[0,0]])).toMatchObject({ grade: 'blunder', exact: true, loss: .5 });
});

it('三宫六格保和，三个败着已证严重失误，余下落点只比较原始复查分差', () => {
  const a = step([[.5,.5],[0,1],[0,.5],[0,1],[0,0],[0,0],[0,0]], [.319,.267,.184,.041,.028,.192,.12]);
  expect(a).toMatchObject({ exact: false, ai: { grade: 'best', loss: 0 } });
  expect(a.choices.find(c => c.actual.id === 2)!.ai!.loss).toBeCloseTo(.135);
  for (const c of a.choices.filter(c => !c.actual.high))
    expect(c).toMatchObject({ grade: 'blunder', exact: true, loss: { low: .5, high: 1 } });

  const previous = step([[0,1],[0,1],[0,.5],[0,1],[0,0],[0,0],[0,0]], [.277,.118,.092,.031,.167,.337,.06]);
  expect(previous).toMatchObject({ ai: { grade: 'inaccuracy', leader: 5 }, exact: false });
  for (const c of previous.choices.slice(4)) expect(c).toMatchObject({ grade: 'unrated', exact: false, loss: null });
});

it('两处必和的理论损失相同，不让不同估分把其中一处判为失误或独占最佳', () => {
  const b = step([[.5,.5],[.5,.5],[0,1]], [.48,.06,.36]);
  for (const c of b.choices.slice(0, 2)) expect(c).toMatchObject({ grade: 'unrated', exact: false, brilliant: false, loss: null });
  expect(b.choices.slice(0, 2).map(c => c.ai?.grade)).toEqual(['best', 'blunder']);
});

it('用全部可能的终局直接校验损失界限和实证评级，包含自身上界唯一最高的情况', () => {
  const kinds: [number, number][] = [[0,0],[0,.5],[0,1],[.5,.5],[.5,1],[1,1]];
  const outcomes = ([l,h]: [number, number]) => [0,.5,1].filter(n => n >= l && n <= h);
  for (const a of kinds) for (const b of kinds) for (const c of kinds) {
    const losses = outcomes(a).flatMap(x => outcomes(b).flatMap(y => outcomes(c).map(z => Math.max(x,y,z) - x)));
    const lo = Math.min(...losses), hi = Math.max(...losses);
    for (const estimates of [[], [.96,.02,.87], [.01,.88,.13]]) {
      const row = step([a,b,c], estimates);
      expect(lossBounds(row.analysis.choices)(row.actual)).toEqual({ low: lo, high: hi });
      expect(row.exact).toBe(hi === 0 || lo > 0);
      if (row.exact) {
        expect(row.grade).toBe(lo ? 'blunder' : row.reason === 'equal' ? 'equal' : 'best');
        expect(row.loss).toEqual(row.grade === 'equal' ? null : lo === hi ? lo : { low: lo, high: hi });
      }
    }
  }
});

it('网络预测下一家的胜和负，要换算回落子方，单次预测不能证明胜负', async () => {
  const settings = presetSettings('standard-default');
  const root = gameRule.create(settings);
  const method = { engine: 'gnn', model: 'test', visits: 0, exploration: 1, symmetric: true } as const;
  const predict = async () => ({ wdl: Float32Array.of(Math.log(8), 0, 0) });
  const separate = await estimateMoves(root, settings, { ...method, symmetric: false }, 0, 1, async () => predict);
  expect(separate.values.every(v => v.representative === undefined)).toBe(true);
  for (const s of [root, gameRule.apply(root, root.grid, moveOf(40, 9))]) {
    const estimates = await estimateMoves(s, settings, method, 0, 1, async () => predict);
    const result = combineRatings(ratingIds(s), undefined, estimates, 0);
    if (s === root) expect(new Set(result.choices.map(c => c.representative ?? c.id)).size).toBe(15);
    expect(result.proved).toBe(0);
    for (const c of result.choices) {
      expect(c.score).toBeCloseTo(.15);
      expect(c.rates?.[s.current * 2]).toBeCloseTo(.1);
      expect(c.rates?.[1]).toBeCloseTo(.1);
      expect(c.rates?.[(1 - s.current) * 2]).toBeCloseTo(.8);
    }
    expect(assessMove(result, result.choices[0]!.id, policy).reason).toBe('flat');
  }
});

it('宫间八个首步对称等价。共用一棵树做两次复查，估算不冒充胜负证明', async () => {
  const settings = presetSettings('scoring-cross-balanced');
  const root = gameRule.create(settings), ids = ratingIds(root);
  expect(ids).toEqual([9, 11, 27, 33, 47, 53, 69, 71]);
  const method = { engine: 'gnn', model: 'test', visits: 32, exploration: 1, symmetric: true } as const;
  let calls = 0;
  const estimates = await estimateMoves(root, settings, method, 0, 1, async () => async ({ cells }) => {
    calls++;
    return { wdl: Float32Array.of(0, .1, .2), policy: new Float32Array(cells.length) };
  });
  expect(calls).toBeLessThanOrEqual(32);
  expect(estimates.units).toBe(32);
  const a = combineRatings(ids, undefined, estimates, 0);
  expect(a.proved).toBe(0);
  const choices = assessMoves(a, policy);
  for (const c of choices) {
    expect(c).toMatchObject({ grade: 'equal', reason: 'symmetric', exact: true, loss: null });
    expect(c.actual.representative).toBe(9);
    expect(c.actual.first).toBeTypeOf('number');
    expect(c.actual.second).toBeTypeOf('number');
  }
  const replies = step([[1, 1, 1], [0, 1]]);
  const initial = { ...choices.find(c => c.actual.id === 11)!, choices, analysis: a };
  const [updated] = propagateProofs([initial, replies], policy);
  expect(updated!.analysis.proved).toBe(8);
  expect(updated!.analysis.choices.every(c => c.score === 0 && c.steps === 2)).toBe(true);
  expect(a.proved).toBe(0);
});

it('单次浅搜偏差不能制造妙手，已证结果也不能替代 AI 复查', () => {
  const withSamples = (samples: number[]) => {
    const values = [
      { weak: .5, impressions: [.5, .5, .5, .5] },
      { weak: .6, impressions: samples },
    ];
    return assessMove(combineRatings([0,1], { bounds: [[1,1],[0,0]], nodes: 6 }, { ...empty, values }, 0), 0, policy);
  };
  expect(withSamples([.9,.5,.5,.5]).brilliant).toBe(false);
  expect(withSamples([.6,.6,.6,.6])).toMatchObject({ grade: 'best', exact: true, brilliant: false });
});

it('未解的其他候选不妨碍证明必胜或错失必胜，但单独证明实着是和棋还不足以判断优劣', () => {
  const a = combineRatings([0,1,2], { bounds: [[1,1],[.5,.5]], nodes: 1 }, empty, 0);
  expect(assessMove(a, 1, policy)).toMatchObject({ grade: 'blunder', exact: true });
  const b = combineRatings([1,2], { bounds: [undefined,[.5,.5]] , nodes: 1 }, empty, 0);
  expect(assessMove(b, 1, policy)).toMatchObject({ grade: 'unrated', exact: false });
  const bounded = combineRatings([0,1,2], { bounds: [[.5,.5],[0,.5],[0,0]], nodes: 8 }, empty, 0);
  expect(assessMove(bounded, 0, policy)).toMatchObject({ exact: true, grade: 'best', loss: 0 });
  expect(assessMove(bounded, 1, policy)).toMatchObject({ exact: false, grade: 'unrated' });
  expect(assessMove(bounded, 2, policy)).toMatchObject({ exact: true, grade: 'blunder', loss: .5 });
  const c = combineRatings([0,1], { bounds: [[0,0],[0,0]], nodes: 2 }, empty, 0);
  expect(assessMoves(c, policy)).toMatchObject([0, 1].map(id => ({
    actual: { id }, grade: 'equal', loss: null, brilliant: false, exact: true,
  })));
  expect(assessMove(combineRatings([1], undefined, empty, 0), 1, policy)).toMatchObject({ grade: 'forced', loss: null });
});

it('引导搜索和终局搜索的证明取交集，不能用冲突的结果覆盖已知界限', () => {
  const proof: Proof = { bounds: [[.5, 1]], nodes: 1 };
  const merge = (score: number) => combineRatings([0], proof, { ...empty, proven: [[score]] }, 1);
  expect(merge(.5).choices[0]).toMatchObject({ exact: true, score: .5 });
  expect(() => merge(0)).toThrow('证明冲突');
});

const standard = presetSettings('standard-default');
const initial = gameRule.create(standard);
const search = { engine: 'mcts', strategy: 'auto', iterations: 4096, weakIterations: 128 } as const;

it('极短预算按整轮分配，探测与第二组等量时可直接比较，不能再充当妙手基准', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(10);
  onTestFinished(() => { clock.mockRestore(); });
  // 固定时钟，触发剩余预算不足以再开两个 16 次模拟组的分支。
  const short = await estimateMoves(initial, standard, search, 10.2, 831);
  const two = await estimateMoves(initial, standard, search, 0, 831, undefined, { recheck: 32 });
  expect(short).toMatchObject({ stop: 'short', units: 32, weakUnits: 0 });
  expect(short.values).toEqual(two.values);
  expect(short.values.every(v => v?.second !== undefined && v.weak === undefined)).toBe(true);
});

it('两轮校准共用同一批原始模拟，重评保留终局证明与步数', async () => {
  const estimates = await estimateMoves(initial, standard, search, 0, 831);
  const ids = ratingIds(initial);
  const raw = combineRatings(ids, undefined, estimates, 0);
  const calibrated = projectAnalysis(raw, true, true);
  for (const c of calibrated.choices) {
    expect(c.rawRates).toBe(estimates.values[c.id]?.rates);
    expect(c.score).toBeCloseTo(c.rates![0] + c.rates![1] / 2);
    expect(c.estimate).toBeCloseTo((c.first! + c.second!) / 2);
  }
  expect(raw.choices[0]?.rawRates).toBeUndefined();
  const bounds: Proof['bounds'] = [];
  bounds[ids[0]!] = [1, 1, 5];
  const known = combineRatings(ids, { bounds, nodes: 20 }, empty, 1);
  const merged = retainProofs(raw, known);
  expect(merged.choices[0]).toMatchObject({ score: 1, exact: true, steps: 5 });
  expect(merged.proved).toBe(1);
  expect(raw.proved).toBe(0);
});

it('校准只对适用规则、策略和样本量生效，宫内连线从第七手开始', () => {
  const settings = { ...presetSettings('scoring-default'), firstBoards: '*', firstCells: '*' };
  const profile = calibrationFor({ settings });
  const sample = { engine: 'mcts', wins: [392, 9127], draws: 481, playouts: 10000, plies: 300000,
    elapsedMs: 10, truncated: false, decided: false } as const;
  expect(calibrationFor({ settings }, 'classic')).toBe(false);
  expect(calibrateMcts(sample, 6, profile)).toBeUndefined();
  expect(calibrateMcts(sample, 7, profile)).toBeDefined();
  expect(calibrateMcts({ ...sample, playouts: 500 }, 7, profile)).toBeUndefined();
  expect(calibrateMcts({ ...sample, decided: true }, 7, profile)).toBeUndefined();
  expect(calibrateMcts(sample, 41, profile)?.map(p => Math.round(p * 1000))).toEqual([6, 25, 968]);
});

it('二宫六格 AI 首选却必负，证明和反推只改变推荐、求解结论与损失', () => {
  const values = [.359,.577,.118,.017,.01,.243].map(estimate => ({ estimate, first: estimate, second: estimate }));
  const initial = combineRatings([0,1,2,3,4,5], undefined, { ...empty, values }, 0);
  const completed = refineAnalysis(initial, { bounds: [[.5,.5],[0,0,16],[0,0],[0,0],[0,0],[0,0]], nodes: 100 });
  const ai = (analysis: typeof initial) => assessMoves(analysis, policy).map(c => [c.actual.id, c.ai]).sort();
  expect(ai(completed)).toEqual(ai(initial));
  const entries = assessMoves(completed, policy);
  expect(entries[0]).toMatchObject({ actual: { id: 0 }, grade: 'best', loss: 0, ai: { grade: 'blunder', leader: 1 } });
  expect(entries[1]).toMatchObject({ actual: { id: 1 }, grade: 'blunder', loss: .5, ai: { grade: 'best', loss: 0 } });
  const before = step([[0,1],[0,1]], [.8,.6]);
  const [after] = propagateProofs([before, step([[1,1],[0,1]])], policy);
  expect(after!.actual.low).toBe(0);
  expect(after!.actual.high).toBe(0);
  expect(after!.best?.id).toBe(1);
  expect(after!.ai).toEqual(before.ai);
});

it('证明不补齐 AI 估分，双方都可能赢时不将估计差距计为已证损失', () => {
  const a = step([[1,1],[0,1]], [.576,.738]);
  expect(a.choices[1]).toMatchObject({ ai: { grade: 'best' }, exact: false, loss: null });
  const filled = step([[1,1],[1,1]], [.576,.738]);
  expect(filled.choices.map(c => c.ai)).toEqual(a.choices.map(c => c.ai));
  expect(filled.choices.every(c => c.grade === 'equal' && c.loss === null)).toBe(true);
  expect(step([[0,1],[0,0]], [.4]).ai).toBeUndefined();
});
