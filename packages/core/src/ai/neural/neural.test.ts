import { expect, it } from 'vitest';
import { createRng } from '../../rng';
import { conquestRule, scoringRule, standardRule } from '../../rules';
import { evaluateNeural } from './evaluate';
import { GRAPH_WIDTH, graphEncoder, type Predictor } from './graph';

it('长方形棋盘区分所属宫与指向宫，跨宫计分不会重复宫内连线', () => {
  const state = scoringRule.create({
    ...scoringRule.defaults(), cols: 2, rows: 3, k: 2, crossLines: true,
    firstCells: '2x3:3,0,0,0,0,0', routing: '2x3:6,6,1,1,1,1',
  });
  const encode = graphEncoder(state);
  const legal = scoringRule.legal(state, state.grid);
  const { nodes, edges, cells } = encode(state, legal);
  expect([...cells].filter(i => nodes[i * GRAPH_WIDTH + 10])).toEqual([0, 1]);
  expect(Array.from(edges.slice(0, 12))).toEqual([0, 36, 0, 36, 0, 1, 0, 41, 2, 41, 0, 3]);
  const count = (kind: number) => nodes.filter((v, i) => i % GRAPH_WIDTH === kind && v === 1).length;
  expect([count(2), count(3), count(4)]).toEqual([66, 41, 0]);
  const next = scoringRule.apply(state, state.grid, legal[0]!);
  const after = encode(next, scoringRule.legal(next, state.grid));
  expect(after.nodes[9]).toBe(1);
  expect(after.nodes[41 * GRAPH_WIDTH + 12]).toBe(1);
  expect(after.nodes[10]).toBe(0);
});

it('直接选点屏蔽非法高分，PUCT 将对方的胜势视作本方的劣势', async () => {
  const state = standardRule.create({ ...standardRule.defaults(), cols: 2, rows: 2, firstCells: '2x2:3,0,0,0' });
  const ai = standardRule.ais.find(a => a.id === 'gnn')!;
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

it('纯价值模型拒绝直接选点，搜索使用随机顺序和本方价值区分访问数相同的走法', async () => {
  const state = standardRule.create({ ...standardRule.defaults(), cols: 2, rows: 2, firstCells: '2x2:3,0,0,0' });
  const factory = standardRule.ais.find(a => a.id === 'gnn')!;
  const predict: Predictor = async ({ nodes }) => ({ wdl: Float32Array.from(nodes[9] ? [20, 0, 0] : [0, 0, 20]) });
  const choose = (seed: number, visits: number, mode = 'puct') => factory.create(
    { model: 'test', mode, budget: 'work', visits }, { loadModel: async () => predict }, createRng(seed),
  ).selectMove(state, state.current);
  await expect(choose(0, 3, 'policy')).rejects.toThrow('纯价值模型不支持直接选点');
  expect(await choose(0, 2)).not.toEqual(await choose(1, 2));
  for (const seed of [0, 1]) expect(await choose(seed, 3)).toEqual({ board: 0, cell: 1 });
});

it('抢宫达到目标后按真实终局停止搜索，非法模型输出不可代替走法', async () => {
  const rule = conquestRule;
  let state = rule.create({ ...rule.defaults(), cols: 2, rows: 2, target: 1 });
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
  expect(await evaluateNeural(rule, state, options, 0, load))
    .toMatchObject({ proven: true, probabilities: [1, 0, 0], visits: 2, playouts: 0 });
  const won = rule.apply(state, state.grid, rule.legal(state, state.grid)[0]!);
  expect(await evaluateNeural(rule, won, options, 0, async () => { throw Error('终局不应加载模型'); }))
    .toMatchObject({ decided: true, wins: [1, 0] });
  policy[0] = NaN;
  await expect(ai.selectMove(state, state.current)).rejects.toThrow('模型输出无效');
});

it.each(['纯价值', '双头'])('%s模型预测换算为先手视角，搜索保留和棋概率，只有完整换边对局计入统计', async kind => {
  const rule = standardRule;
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
    evaluateNeural(rule, state, { ...options, mode }, 0, load, createRng(42));
  const close = (values: number[]) => values.map(value => expect.closeTo(value, 6));
  expect(await predict(after, 'value')).toMatchObject({ probabilities: close([.1, .3, .6]), playouts: 0 });
  expect(calls).toBe(1);
  expect(await predict(start, 'puct')).toMatchObject({ probabilities: close([.35, .3, .35]), visits: 2 });
  const pair = await predict(start, 'verify');
  if ('probabilities' in pair) throw Error('对弈应返回终局统计');
  expect(pair.playouts).toBe(2);
  expect(pair.wins[0] + pair.wins[1] + pair.draws).toBe(2);
  expect(pair.plies).toBeGreaterThan(2);
});
