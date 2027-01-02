import { expect, it } from 'vitest';
import { moveOf } from '../../engine';
import { createRng } from '../../rng';
import { gameRule as rule } from '../../rules';
import { conquest, scoring } from '../../test/game';
import { infer, neuralSearch } from './search';
import { evaluateNeural } from './evaluate';
import { GRAPH_WIDTH, graphEncoder, type Predictor } from './graph';

it('长方形棋盘区分所属宫与指向宫，宫间计分不会重复宫内连线', () => {
  const state = rule.create({
    ...scoring, cols: 2, rows: 3, k: 2, crossWeight: 1,
    firstBoards: '*', firstCells: '2x3:3,0,0,0,0,0', routing: '2x3:6,6,1,1,1,1',
  });
  const encode = graphEncoder(state);
  const legal = rule.legal(state, state.grid);
  const { nodes, edges, cells } = encode(state, legal);
  expect([...cells].filter(i => nodes[i * GRAPH_WIDTH + 10])).toEqual([0, 1]);
  expect(Array.from(edges.slice(0, 12))).toEqual([0, 36, 0, 36, 0, 1, 0, 41, 2, 41, 0, 3]);
  const count = (kind: number) => nodes.filter((v, i) => i % GRAPH_WIDTH === kind && v === 1).length;
  expect([count(2), count(3), count(4)]).toEqual([66, 41, 0]);
  const next = rule.apply(state, state.grid, legal[0]!);
  const after = encode(next, rule.legal(next, state.grid));
  expect(after.nodes[9]).toBe(1);
  expect(after.nodes[41 * GRAPH_WIDTH + 12]).toBe(1);
  expect(after.nodes[10]).toBe(0);
});

it('直接选点屏蔽非法高分，PUCT 将对方的胜势视作本方的劣势', async () => {
  const state = rule.create({ ...rule.defaults(), cols: 2, rows: 2, firstCells: '2x2:3,0,0,0' });
  const ai = rule.ais.find(a => a.id === 'gnn')!;
  const predict: Predictor = async ({ nodes, cells }) => ({
    policy: Float32Array.from(cells, i => i > 1 ? 1000 : 1 - i),
    wdl: Float32Array.from(nodes[9] ? [20, 0, 0] : [0, 0, 20]),
  });
  const choose = (mode: string) => ai.create(
    { model: 'test', mode, budget: 'work', visits: 4 }, { loadModel: async () => predict },
  ).selectMove(state, state.current);
  expect(await choose('policy')).toEqual({ board: 0, cell: 0 });
  expect(await choose('puct')).toEqual({ board: 0, cell: 1 });
});

it('零温搜索在热门着明显偏负时保和，仍保留未证局面的真实读数和有温度采样', async () => {
  let s = rule.create({ ...scoring, cols: 2, rows: 2, k: 2, firstBoards: '*', firstCells: '*', ranking: 'score' });
  for (const id of [8, 0, 2, 9, 6, 10, 11, 12, 3, 15]) s = rule.apply(s, s.grid, moveOf(id, 4));
  const draw = moveOf(14, 4), other = moveOf(13, 4);
  expect(rule.apply(s, s.grid, draw).settled?.kind).toBe('draw');
  const search = (edge: number, temperature = 0) => {
    const predict: Predictor = async ({ nodes, cells }) => ({
      wdl: Float32Array.from(nodes[8 * GRAPH_WIDTH + 9] ? [edge, -12, 0] : [0, -12, edge]),
      policy: Float32Array.from(cells, i => i === 14 ? .5 : 0),
    });
    return neuralSearch(rule, s, predict, {
      mode: 'puct', limit: 4, timeLimitMs: 0, temperature, exploration: 1.5, rng: createRng(1),
    });
  };
  const safe = await search(1.2), sample = await search(1.2, .01);
  expect(safe).toMatchObject({ move: draw, visits: 4, proven: false });
  expect(sample).toMatchObject({ move: other, visits: 4, proven: false, probabilities: safe.probabilities });
  expect((await search(.9)).move).toEqual(other);
});

it('纯价值模型拒绝直接选点，搜索使用随机顺序和本方价值区分访问数相同的走法', async () => {
  const state = rule.create({ ...rule.defaults(), cols: 2, rows: 2, firstCells: '2x2:3,0,0,0' });
  const factory = rule.ais.find(a => a.id === 'gnn')!;
  const predict: Predictor = async ({ nodes }) => ({ wdl: Float32Array.from(nodes[9] ? [20, 0, 0] : [0, 0, 20]) });
  const choose = (seed: number, visits: number, mode = 'puct') => factory.create(
    { model: 'test', mode, budget: 'work', visits }, { loadModel: async () => predict }, createRng(seed),
  ).selectMove(state, state.current);
  await expect(choose(0, 3, 'policy')).rejects.toThrow('纯价值模型不支持直接选点');
  const expected = [await choose(0, 2), await choose(1, 2)];
  expect(expected[0]).not.toEqual(expected[1]);
  expect(await Promise.all([choose(0, 2), choose(1, 2)])).toEqual(expected);
  for (const seed of [0, 1]) expect(await choose(seed, 3)).toEqual({ board: 0, cell: 1 });
});

it('引导搜索保留完整合法格给模型，即便策略反对也先挡住对方下一手的必胜', async () => {
  let state = rule.create({ ...conquest, cols: 2, rows: 2, k: 2, target: 1, firstCells: '*' });
  for (const index of [0, 1, 5, 6, 10]) {
    state = rule.apply(state, state.grid, moveOf(index, 4));
  }
  const predict: Predictor = async ({ nodes, cells }) => {
    expect([...cells].filter(i => nodes[i * GRAPH_WIDTH + 10])).toEqual([8, 9, 11]);
    return { wdl: new Float32Array(3) };
  };
  const dual: Predictor = async graph => ({ ...await predict(graph), policy: Float32Array.from(graph.cells, i => i === 8 ? 100 : 0) });
  const search = (model: Predictor, mode: 'policy' | 'puct') => neuralSearch(rule, state, model, {
    mode, limit: 2, timeLimitMs: 0, temperature: 0, exploration: .45, rng: createRng(1),
  });
  expect((await search(dual, 'policy')).move).toEqual(moveOf(8, 4));
  for (const model of [predict, dual]) {
    expect(await search(model, 'puct')).toMatchObject({ move: moveOf(11, 4), proven: false });
  }
});

it('抢宫达到目标后按真实终局停止搜索，非法模型输出不可代替走法', async () => {
  let state = rule.create({ ...conquest, cols: 2, rows: 2, target: 1 });
  for (const index of [1, 0]) state = rule.apply(state, state.grid, rule.legal(state, state.grid)[index]!);
  const factory = rule.ais.find(ai => ai.id === 'gnn')!;
  let calls = 0;
  const policy = new Float32Array(16);
  const ai = factory.create({ model: 'test', budget: 'work', visits: 8 }, {
    loadModel: async () => async () => {
      calls++;
      return { policy, wdl: Float32Array.of(0, 0, 10) };
    },
  });
  expect(await ai.selectMove(state, state.current)).toEqual({ board: 0, cell: 0 });
  expect(calls).toBe(1);
  const load = async () => async () => ({ policy, wdl: Float32Array.of(0, 0, 10) });
  const options = { mode: 'puct', model: 'test', visits: 8, exploration: 1.5 } as const;
  policy.fill(100, 1);
  const found = await neuralSearch(rule, state, await load(), {
    ...options, mode: 'evaluate', limit: 8, probe: 4, timeLimitMs: 0, temperature: 0, rng: createRng(12),
  });
  expect(found).toMatchObject({ proven: true, steps: 1, probe: [1, 0, 0] });
  const budget = { neural: options, playouts: 0, timeLimitMs: 0 };
  expect(await evaluateNeural(rule, state, budget, load))
    .toMatchObject({ proven: true, probabilities: [1, 0, 0], visits: 1, playouts: 0 });
  const won = rule.apply(state, state.grid, found.move);
  expect(await evaluateNeural(rule, won, budget, async () => { throw Error('终局不应加载模型'); }))
    .toMatchObject({ decided: true, wins: [1, 0] });
  policy[0] = NaN;
  await expect(ai.selectMove(state, state.current)).rejects.toThrow('模型输出无效');
});

it('复查复用初看，读取中间胜率和独立搜索一致，保留先手视角', async () => {
  const start = rule.create(scoring);
  const s = rule.apply(start, start.grid, rule.legal(start, start.grid)[0]!);
  const encode = graphEncoder(s);
  let calls = 0;
  const predict: Predictor = async ({ cells }) => {
    ++calls;
    return { policy: new Float32Array(cells.length), wdl: Float32Array.of(2, 1, 0) };
  };
  const options = { mode: 'evaluate', timeLimitMs: 0, temperature: 0, exploration: 1.5, rng: createRng(42) } as const;
  const initialPrediction = await infer(predict, encode(s, rule.legal(s, s.grid)));
  const result = await neuralSearch(rule, s, predict, { ...options, initialPrediction, limit: 11, probe: 5 }, encode);
  expect(calls).toBe(11);
  expect(result.probe).toEqual((await neuralSearch(rule, s, predict, { ...options, limit: 5 })).probabilities);
  expect(result.probabilities).toEqual((await neuralSearch(rule, s, predict, { ...options, limit: 11 })).probabilities);
});

it('引导搜索只报告可证的最短胜或最长抵抗，并区分不同长度的保和路线', async () => {
  const root = rule.create({ ...scoring, cols: 2, rows: 2, k: 2, firstBoards: '*', firstCells: '*' });
  const predict: Predictor = async () => ({ policy: new Float32Array(16), wdl: new Float32Array(3) });
  for (const [path, steps] of [
    [[5, 4, 2, 10, 11, 14, 9, 7, 12, 3], 5],
    [[12, 1, 4, 2, 9, 5, 7, 14, 8, 3, 15], 4],
    [[7, 15, 14, 11, 12, 0, 1, 4, 2], 7],
    [[3, 15, 14, 10, 8, 1, 5, 6, 9], { draws: [5,7], complete: true }],
  ] as const) {
    const s = path.reduce((s, m) => rule.apply(s, s.grid, moveOf(m, 4)), root);
    const result = await neuralSearch(rule, s, predict, {
      mode: 'evaluate', limit: 96, timeLimitMs: 0, temperature: 0, exploration: 1.5, rng: createRng(1),
    });
    expect(result).toMatchObject({ proven: true, steps });
  }
});

it('首步后限制消失，等价起点只合并已验证对称的模型，按先手视角显示', async () => {
  const start = rule.create(scoring);
  const neural = { mode: 'value', model: 'test', visits: 1, exploration: 1.5 } as const;
  const predict = (state: typeof start, symmetric: boolean) => evaluateNeural(rule, state,
    { neural, timeLimitMs: 0, playouts: 0 }, async () => Object.assign(
      async () => ({ wdl: Float32Array.of(0, 0, 2) }), { symmetric }));
  const after = rule.apply(start, start.grid, rule.legal(start, start.grid)[0]!);
  const result = await predict(after, true);
  expect(result).toMatchObject({ opening: undefined, probabilities: [expect.closeTo(.787, 3), expect.any(Number), expect.any(Number)] });
  const partial = rule.create({ ...scoring, firstBoards: '*', firstCells: '3x3:0,0,0,0,42,0,0,0,0' });
  for (const root of [start, partial]) {
    expect(await predict(root, true)).toMatchObject({ ...result, opening: { board: 4, cell: 1 }, visits: 1, elapsedMs: expect.any(Number) });
  }
  expect(await predict(start, false)).toMatchObject({ visits: 4 });
  expect(await predict(rule.create(rule.defaults()), true)).toMatchObject({ visits: 15 });
});

it('空盘只比较允许的首步，按胜一分和半分选择，保留该落点的胜和负', async () => {
  const root = rule.create({ ...rule.defaults(), firstCells: '3x3:5,0,0,0,0,0,0,0,0' });
  const neural = { mode: 'value', model: 'test', visits: 1, exploration: 1.5 } as const;
  const predict: Predictor = async ({ nodes }) => {
    const cell = [0, 2].find(i => nodes[i * GRAPH_WIDTH + 9]);
    expect(cell).toBeDefined();
    return { wdl: Float32Array.from(cell === 0 ? [5, 1, 4] : [1, 6, 3], Math.log) };
  };
  const result = await evaluateNeural(rule, root, { neural, timeLimitMs: 0, playouts: 0 }, async () => predict);
  expect(result).toMatchObject({ opening: { board: 0, cell: 2 }, visits: 2, playouts: 0,
    openings: { symmetric: false, choices: [
      { move: { board: 0, cell: 0 }, probabilities: [.4, .1, .5].map(x => expect.closeTo(x, 6)) },
      { move: { board: 0, cell: 2 }, probabilities: [.3, .6, .1].map(x => expect.closeTo(x, 6)) },
    ] },
    probabilities: [.3, .6, .1].map(x => expect.closeTo(x, 6)) });
});

it.each(['纯价值', '双头'])('%s模型预测换算为先手视角，搜索保留和棋概率，只有完整换边对局计入统计', async kind => {
  const start = rule.create({ ...rule.defaults(), cols: 2, rows: 2, firstCells: '2x2:1,0,0,0' });
  const after = rule.apply(start, start.grid, rule.legal(start, start.grid)[0]!);
  const options = { model: 'test', visits: 2, exploration: 1.5 };
  let calls = 0;
  const load = async () => async () => {
    calls++;
    const wdl = Float32Array.from([6, 3, 1], Math.log);
    return kind === '双头' ? { policy: new Float32Array(16), wdl } : { wdl };
  };
  const predict = (state: typeof start, mode: 'value' | 'puct' | 'verify') =>
    evaluateNeural(rule, state, { neural: { ...options, mode }, timeLimitMs: 0, playouts: mode === 'verify' ? 4 : 0 }, load, createRng(42));
  const close = (values: number[]) => values.map(value => expect.closeTo(value, 6));
  expect(await predict(after, 'value')).toMatchObject({ probabilities: close([.1, .3, .6]), playouts: 0 });
  expect(calls).toBe(1);
  expect(await predict(start, 'puct')).toMatchObject({ probabilities: close([.35, .3, .35]), visits: 2 });
  const games = await predict(start, 'verify');
  if ('probabilities' in games) throw Error('对弈应返回终局统计');
  expect(games.playouts).toBe(4);
  expect(games.wins[0] + games.wins[1] + games.draws).toBe(4);
  expect(games.plies).toBeGreaterThan(4);
});

it('神经网络续搜只计算新增叶子，压紧后每个局面仍对应原走法', async () => {
  const cache = {};
  let s = rule.create(scoring);
  const { grid } = s;
  let calls = 0;
  const predict: Predictor = async ({ cells }) => {
    ++calls;
    return { wdl: Float32Array.of(-8, 8, -8), policy: Float32Array.from(cells, i => -10 * i) };
  };
  for (let i = 0; i < 3; ++i) {
    calls = 0;
    const result = await neuralSearch(rule, s, predict, {
      mode: 'puct', cache, limit: 12, timeLimitMs: 0, temperature: 0, exploration: 1.5, rng: createRng(17),
    });
    expect(result.visits).toBe(12);
    expect(result.reused + calls).toBe(result.visits);
    expect(result.reused > 0).toBe(i > 0);
    expect(result.move).toEqual(rule.legal(s, grid)[0]);
    s = rule.apply(s, grid, result.move);
    s = rule.apply(s, grid, rule.legal(s, grid)[0]!);
  }
});

it('首步仅复用保留规则的对称局面，策略分数变换回实际落点', async () => {
  const predict: Predictor = async ({ nodes, cells }) => {
    const marks = new Int32Array(9);
    for (const i of cells) if (nodes[i * GRAPH_WIDTH + 9]) ++marks[Math.floor(i / 9)]!;
    const policy = Float32Array.from(cells, i => marks[i % 9]! * 3);
    const wdl = Float32Array.of(marks[4]!, 0, nodes[40 * GRAPH_WIDTH + 9]!);
    return { wdl, policy };
  };
  for (const opening of [{ firstBoards: 'center', firstCells: 'side' }, { firstBoards: '*', firstCells: '3x3:7,3,0,0,0,0,0,0,0' }]) {
    const state = rule.create({ ...rule.defaults(), ...opening });
    const search = (fn: Predictor) => neuralSearch(rule, state, fn, {
      mode: 'puct', limit: 640, timeLimitMs: 0, temperature: 0, exploration: 1.5, rng: createRng(73),
    });
    const full = await search((graph, output) => predict(graph, output));
    const cached = await search(Object.assign(predict, { symmetric: true }));
    expect(cached.shared > 0).toBe(opening.firstBoards === 'center');
    expect(cached.predictions + cached.shared).toBe(full.predictions);
    expect(cached.move).toEqual(full.move);
    expect(cached.probabilities).toEqual(full.probabilities);
  }
});
