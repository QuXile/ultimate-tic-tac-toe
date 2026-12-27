import { expect, it } from 'vitest';
import { createRng } from './rng';
import { gameRule as rule } from './rules';
import { mctsSearch, MCTS_TUNING_DEFAULTS } from './ai/mcts';
import { addTally, emptyTally, estimateWinRate, estimateWinRateMcts, fairnessRates } from './winRate';

it('两种估算都统计实际胜负和，公平性按合计样本计算', () => {
  const start = rule.create({ ...rule.defaults(), cols: 2, rows: 2 });
  const grid = start.grid;
  for (const estimate of [estimateWinRate, estimateWinRateMcts]) {
    const run = (playouts: number) => estimate(rule, grid, start, {
      budget: { playouts, timeLimitMs: 0 }, rng: createRng(11),
    });
    const a = run(300);
    expect(a.wins[0] + a.wins[1] + a.draws).toBe(300);
    expect(a.plies).toBeGreaterThan(0);
    if (a.engine === 'mcts') expect(a.q).toEqual(a.wins.map(n => (n + a.draws / 2) / 300));
    const b = run(100);
    const total = addTally(addTally(emptyTally(), a), b);
    expect(fairnessRates(total)).toMatchObject({
      p0: (a.wins[0] + b.wins[0]) / 400, p1: (a.wins[1] + b.wins[1]) / 400,
      draw: (a.draws + b.draws) / 400,
    });
    let time = 0;
    const capped = estimate(rule, grid, start, { budget: { playouts: 0, timeLimitMs: 10 }, now: () => time++ });
    expect(capped.plies).toBeGreaterThan(0);
    expect(capped.truncated).toBe(true);
    expect(() => run(0)).toThrow();
  }
});

it('限制模拟步数时，随机对局从起点计数，树搜索从展开的叶子计数', () => {
  const s = rule.create(rule.defaults());
  const options = { budget: { playouts: 4, timeLimitMs: 0 }, maxPlies: 1, rng: createRng(19) };
  expect(estimateWinRate(rule, s.grid, s, options)).toMatchObject({ plies: 4, draws: 4 });
  expect(estimateWinRateMcts(rule, s.grid, s, options)).toMatchObject({ plies: 8, draws: 4 });
});

it('共享搜索树的结果按批次比较波动，避免低估抽样误差', () => {
  const batch = (x: number) => ({ ...emptyTally(), playouts: 100, wins: [x, 100 - x] as const });
  const rates = fairnessRates(addTally(batch(40), batch(60)));
  expect(rates.halfWidth).toBeCloseTo(0.196);
});

it('逐手评估与两名 MCTS 棋手从中局换边下完的结果一致', () => {
  const start = rule.create({ ...rule.defaults(), cols: 2, rows: 2 });
  const grid = start.grid;
  const root = rule.apply(start, grid, rule.legal(start, grid)[1]!);
  const seed = createRng(7).int(2 ** 32);
  const wins = [0, 0];
  let draws = 0, plies = 0;
  for (const pair of [[seed, seed + 1], [seed + 1, seed]]) {
    const players = pair.map(createRng);
    let s = root;
    while (!rule.outcome(s, grid)) {
      const { move } = mctsSearch(rule, s, { ...MCTS_TUNING_DEFAULTS, iterations: 60, rng: players[rule.current(s)] });
      s = rule.apply(s, grid, move);
      plies++;
    }
    const end = rule.outcome(s, grid)!;
    if (end.kind === 'win') wins[end.winner]!++;
    else draws++;
  }
  const result = estimateWinRateMcts(rule, grid, root, {
    budget: { playouts: 2, timeLimitMs: 0, movePlayouts: 60 }, rng: createRng(7),
  });
  expect(result).toMatchObject({ engine: 'duel', playouts: 2, plies, draws, wins });
});

it('对局结束后胜率是确定值', () => {
  let s = rule.create(rule.defaults());
  while (rule.outcome(s, s.grid) === null) s = rule.apply(s, s.grid, rule.legal(s, s.grid)[0]!);
  const end = rule.outcome(s, s.grid)!;
  const r = estimateWinRateMcts(rule, s.grid, s, { budget: { playouts: 100, timeLimitMs: 0 } });
  expect(r).toMatchObject({ decided: true, playouts: 1, plies: 0, nodes: 0 });
  expect(end.kind === 'win' ? r.wins[end.winner] : r.draws).toBe(1);
});
