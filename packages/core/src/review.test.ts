import { expect, it } from 'vitest';
import { moveOf } from './engine';
import { presetSettings } from './presets';
import { gameRule } from './rules';
import { estimateMoves, prove, ratingIds } from './ai/review';
import { calibrateMcts, calibrationFor } from './ai/calibration';
import { projectAnalysis, retainProofs, assessMove, assessMoves, combineRatings, propagateProofs, type Estimates, type Proof } from './review';

function replay(moves: number[], preset = 'standard-default') {
  const root = gameRule.create(presetSettings(preset));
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
  const result = combineRatings(ids, prove(s, 2_000_000), empty, 0);
  const outcome = prove(s, 2_000_000, 0, false);
  expect(outcome.nodes).toBeLessThan(result.nodes);
  for (const c of result.choices) expect(outcome.bounds[c.id]).toEqual([c.score, c.score, undefined]);
  expect(result.proved).toBe(6);
  expect(result.choices.filter(c => c.score === 1).map(c => [c.id, c.steps])).toEqual([[18, 3], [23, 5]]);
  expect(result.choices.find(c => c.id === 20)).toMatchObject({ exact: true, steps: { draws: [8,9,10,11,12,13,14,15,16,17,18,19], complete: true } });
  const sample = prove(s, 20_000).bounds[20]?.[2];
  expect(sample).toMatchObject({ draws: expect.arrayContaining([expect.any(Number)]), complete: false });
  expect(assessMove(result, 23, policy)).toMatchObject({ exact: true, grade: 'best', loss: 0 });
  expect(assessMove(result, 20, policy)).toMatchObject({ exact: true, grade: 'blunder', loss: .5 });
});

it('步数包含所选着法，达到步数上限即结算，保和路线等长时才报必和步数', () => {
  const root = gameRule.create({ ...presetSettings('standard-default'), cols: 2, rows: 2, limit: 8 });
  const s = [7, 14, 11, 15, 1, 6].reduce((state, id) => gameRule.apply(state, state.grid, moveOf(id, 4)), root);
  expect(prove(s, 100).bounds[8]).toEqual([.5, .5, 2]);
});

it('跨宫试采 414，后手两处都拿四分，结局却相反', () => {
  const s = replay([22,42,54,6,56,24,55,17,78,62,72,8,73,9,2,18,0,1,11,19,15,60,61,63,7,69,57,27,3,33,58,36,4,44,80,74,26,76,37,10,16,71,79,64,13,40,43,67,38,20,23,51,59,49,41,47,21,31,39,29,25], 'scoring-cross-balanced');
  const a = combineRatings(ratingIds(s), prove(s, 2_000_000), empty, 0);
  expect(assessMove(a, 65, policy)).toMatchObject({ grade: 'best', exact: true, actual: { score: 1, steps: 1 } });
  expect(assessMove(a, 66, policy)).toMatchObject({ grade: 'blunder', exact: true, loss: 1, actual: { steps: 14 } });
});

it('妙手需要两次复查都明显反超初看首选，摇摆、并列和缺少对照均不算', () => {
  const rated = (weak: number | undefined, first: number, second: number, id = 0) => {
    const values = [
      { weak, first, second, estimate: (first + second) / 2 },
      { weak: .7, first: .5, second: .5, estimate: .5 },
    ];
    return assessMove(combineRatings([0, 1], undefined, { ...empty, values }, 0), id, policy);
  };
  expect(rated(.3, .7, .8)).toMatchObject({ grade: 'best', brilliant: true, exact: false });
  expect(rated(.3, .52, .9)).toMatchObject({ grade: 'best', brilliant: false });
  expect(rated(undefined, .7, .8).brilliant).toBe(false);
  expect(rated(.3, .5, .5).loss).toBeNull();
  expect(rated(.3, .6, .9, 1)).toMatchObject({ grade: 'unrated', reason: 'unstable' });
  expect(rated(.3, .35, .9)).toMatchObject({ grade: 'unrated', reason: 'unstable', loss: null, brilliant: false });
});

it('限时只够初看时可暂选，不能计分、判妙手或推翻已证结果', () => {
  const values = [{ weak: .9, impressions: [.9] }, { weak: .2, impressions: [.2] }];
  const estimates = { ...empty, values, weakUnits: 16 };
  const draft = assessMoves(combineRatings([1, 0], undefined, estimates, 0), policy);
  expect(draft[0]?.actual.id).toBe(0);
  expect(draft.every(c => c.reason === 'shallow' && c.loss === null)).toBe(true);
  const proof = { bounds: [[0, 0], [1, 1]] as [number, number][], nodes: 42 };
  expect(assessMoves(combineRatings([1, 0], proof, estimates, 0), policy)[0]).toMatchObject({
    actual: { id: 1, first: undefined, second: undefined }, grade: 'best', exact: true, brilliant: false,
  });
});

it('只解出首选，原先估分接近时不把保和的实着直接判成失误', () => {
  const values = [{ estimate: .33 }, { estimate: .26 }];
  const analyze = (bounds: [number, number][]) => assessMove(
    combineRatings([0, 1], { bounds, nodes: 100 }, { ...empty, values }, 0), 1, policy);
  expect(analyze([[.5,.5],[0,1]])).toMatchObject({ grade: 'unrated', exact: false, reason: 'conflict' });
  expect(analyze([[.5,.5],[0,0]])).toMatchObject({ grade: 'blunder', exact: true, loss: .5 });
});

it('网络预测下一家的胜和负，要换算回落子方，单次预测不能证明胜负', async () => {
  const settings = presetSettings('standard-default');
  const root = gameRule.create(settings);
  const method = { engine: 'gnn', model: 'test', visits: 0, exploration: 1, symmetric: true } as const;
  const predict = async () => ({ wdl: Float32Array.of(Math.log(8), 0, 0) });
  for (const s of [root, gameRule.apply(root, root.grid, moveOf(40, 9))]) {
    const estimates = await estimateMoves(s, settings, method, 0, 1, async () => predict);
    const result = combineRatings(ratingIds(s), undefined, estimates, 0);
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

it('跨宫四个首步对称等价。共用一棵树做两次复查，估算不冒充胜负证明', async () => {
  const settings = presetSettings('scoring-cross-balanced');
  const root = gameRule.create(settings), ids = ratingIds(root);
  expect(ids).toEqual([4, 22, 58, 76]);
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
    expect(c).toMatchObject({ grade: 'equal', reason: 'symmetric', exact: false, loss: null });
    expect(c.actual.first).toBeTypeOf('number');
    expect(c.actual.second).toBeTypeOf('number');
  }
  const replies = step([[1, 1, 1], [0, 1]]);
  const initial = { ...choices.find(c => c.actual.id === 22)!, choices, analysis: a };
  const [updated] = propagateProofs([initial, replies], policy);
  expect(updated!.analysis.proved).toBe(4);
  expect(updated!.analysis.choices.every(c => c.score === 0 && c.steps === 2)).toBe(true);
  expect(a.proved).toBe(0);
});

it('单次浅搜偏差不能制造妙手，全部解出也必须复核初看难度', () => {
  const withSamples = (samples: number[]) => {
    const values = [
      { weak: .5, impressions: [.5, .5, .5, .5] },
      { weak: .6, impressions: samples },
    ];
    return assessMove(combineRatings([0,1], { bounds: [[1,1],[0,0]], nodes: 6 }, { ...empty, values }, 0), 0, policy);
  };
  expect(withSamples([.9,.5,.5,.5]).brilliant).toBe(false);
  expect(withSamples([.6,.6,.6,.6])).toMatchObject({ grade: 'best', exact: true, brilliant: true });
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

it('两轮校准共用同一批原始模拟，重评保留终局证明与步数', async () => {
  const settings = presetSettings('standard-default');
  const state = gameRule.create(settings);
  const method = { engine: 'mcts', strategy: 'auto', iterations: 4096, weakIterations: 128 } as const;
  const estimates = await estimateMoves(state, settings, method, 0, 831);
  const ids = ratingIds(state);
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
