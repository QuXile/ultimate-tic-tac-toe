import { expect, it } from 'vitest';
import { createRng } from '../rng';
import type { Settings } from '../types';
import { gameRule as rule } from '../rules';
import { conquest, scoring, preset } from '../test/game';
import { estimateWinRateMcts } from '../winRate';
import { MCTS_TUNING_DEFAULTS, mctsSearch } from './mcts';
import type { Position } from '../engine';
import { Reply, search } from './wasm';
import { searchControl } from './util';

const kernelFor = (s: Position) => search(s, 'mcts', 1, createRng(0), 0, .56, 0)[Reply.Kernel];

function sample(settings: Settings) {
  const start = rule.create({ ...rule.defaults(), firstBoards: '*', firstCells: '*', ...settings });
  const grid = start.grid;
  const stream = createRng(851);
  let state = start;
  for (let i = 0; i < 16; i++) {
    const legal = rule.legal(state, grid);
    state = rule.apply(state, grid, legal[stream.int(legal.length)]!);
  }
  const run = () => {
    const rng = createRng(132);
    const play = mctsSearch(rule, start, { ...MCTS_TUNING_DEFAULTS, rng, iterations: 512 });
    const rate = estimateWinRateMcts(rule, grid, state, { rng, budget: { playouts: 2048, timeLimitMs: 0 } });
    return { play: { ...play, elapsedMs: 0 }, rate: { ...rate, elapsedMs: 0 }, seed: rng.snapshot() };
  };
  const reference = run();
  search(rule.create({ ...rule.defaults(), cols: 4 }), 'mcts', 2, undefined, 0, .56, 0);
  expect(run()).toEqual(reference);
}

it('切换棋盘再切回来，选点、胜和负样本与随机序列不受前局影响', () => {
  sample({ firstBoards: 'center', firstCells: 'side' });
  sample(scoring);
  sample({ ...preset('line-points'), crossK: 5, macroK: 2 });
  sample({ ...conquest, ownership: 'lead', banX: 'owned', banO: 'owned', ranking: 'territory' });
  sample({ cols: 5, rows: 4, k: 3, routing: 'flipX', ownership: 'cancel', banX: 'ownLine', banO: 'bothLines' });
  sample({ ...scoring, cols: 5, rows: 5, k: 4, crossWeight: 1, banX: 'bothStuck', banO: 'ownStuck', unavailable: 'free' });
});

it('玩法变化时不能误用专用内核', () => {
  expect(kernelFor(rule.create(rule.defaults()))).toBe(0);
  expect(kernelFor(rule.create(scoring))).toBe(1);
  for (const [key, value] of Object.entries({ banX: 'never', banO: 'never', ownership: 'last', ranking: 'territory', routing: 'opposite' })) {
    expect(kernelFor(rule.create({ ...rule.defaults(), [key]: value }))).toBe(2);
  }
  expect(kernelFor(rule.create(conquest))).toBe(2);
  expect(kernelFor(rule.create({ ...scoring, crossWeight: 1 }))).toBe(2);
});

it('专用模拟与逐手更新威胁的通用路径逐样本一致', () => {
  const variants: Settings[] = [
    { rows: 5, cols: 5, k: 3 }, { rows: 4, cols: 5, k: 4, routing: 'flipX' },
    { rows: 5, cols: 5, k: 2, unavailable: 'end' }, { rows: 4, cols: 4, k: 3, ranking: 'territory' },
    { ...conquest, rows: 5, cols: 5, k: 0, ownership: 'first', banX: 'line', banO: 'line' },
  ];
  const presets = ['standard-default', 'standard-lead', 'scoring-cross-balanced', 'scoring-default'].map(preset);
  for (const settings of [...variants, ...presets]) {
    const state = rule.create({ ...rule.defaults(), ...settings });
    const strategy = variants.includes(settings) ? 'classic' : 'auto';
    const run = (maxPlies?: number) => {
      const rng = createRng(7201);
      const result = estimateWinRateMcts(rule, state.grid, state, {
        budget: { strategy, playouts: 512, timeLimitMs: 0 }, rng, maxPlies,
      });
      return { ...result, elapsedMs: 0, seed: rng.snapshot() };
    };
    // 设置无法触及的深度上限会保留逐手检查截断的通用实现。
    expect(run()).toEqual(run(state.cells.length + 1));
  }
});

it('限时模拟按批扩容后，与换过引擎再跑相同次数的样本和随机序列一致', () => {
  const s = rule.create(scoring);
  const reset = () => search(s, 'minimax', 2, createRng(7), 0, 0, 0);
  reset();
  let time = 0;
  const timed = search(s, 'estimate', 8_000_000, createRng(7), 0, .56, 300, () => time++).slice();
  expect(timed[Reply.TimedOut]).toBe(1);
  expect(timed[Reply.Visits]).toBeGreaterThan(65_536);
  reset();
  const exact = search(s, 'estimate', timed[Reply.Visits]!, createRng(7), 0, .56, 0);
  expect(timed.slice(0, Reply.TimedOut)).toEqual(exact.slice(0, Reply.TimedOut));
});

it('连续取消已经开始的搜索后，同一实例还能正常运行', () => {
  const s = rule.create(rule.defaults());
  const flag = searchControl.stop = new Int32Array(new SharedArrayBuffer(4));
  try {
    for (let i = 0; i < 256; ++i) {
      let checks = 0;
      expect(() => search(s, i % 2 ? 'minimax' : 'mcts', i % 2 ? 12 : 1000, createRng(7), 0, .56, 10, () => {
        if (++checks === 2) Atomics.store(flag, 0, 1);
        return 0;
      })).toThrow('搜索已取消');
      Atomics.store(flag, 0, 0);
    }
    expect(search(s, 'estimate', 1024, createRng(7), 0, .56, 0)[Reply.Visits]).toBe(1024);
  } finally { searchControl.stop = undefined; }
});

it('节点额度耗尽时只采用上一次完整搜索，默认和通用棋盘仍使用各自内核', () => {
  for (const base of [rule.defaults(), scoring, preset('standard-lead'), preset('scoring-cross-balanced')]) {
    const s = rule.create({ ...base, firstBoards: '*', firstCells: '*' });
    const run = (depth: number, cap = 0) => search(s, 'minimax', depth, createRng(1), 0, 0, 0, undefined, cap).slice();
    const complete = run(3);
    const cap = complete[Reply.Nodes]! + 1;
    const cut = run(12, cap);
    expect(cut[Reply.Kernel]).toBe(complete[Reply.Kernel]);
    expect([cut[Reply.Pick], cut[Reply.Visits], cut[Reply.Nodes], cut[Reply.TimedOut]])
      .toEqual([complete[Reply.Pick], 3, cap, 2]);
  }
});

it('只有一组对称开局时棋手直接选代表，胜率评估仍跑满指定次数', () => {
  const s = rule.create({ ...scoring, firstBoards: 'center', firstCells: 'side' });
  const run = (job: 'minimax' | 'mcts' | 'estimate', amount: number) =>
    search(s, job, amount, createRng(3), 0, .56, 0)[Reply.Visits];
  expect(run('minimax', 14)).toBe(1);
  expect(run('mcts', 1024)).toBe(1);
  expect(run('estimate', 1024)).toBe(1024);
});

it('续搜复用实际两手经过的分支，累计搜索量守恒，回看和换配置时重建', () => {
  const s = rule.create(scoring), grid = s.grid;
  const cache = {};
  const run = (state: typeof s, key = cache, strategy = 'auto') => mctsSearch(rule, state,
    { ...MCTS_TUNING_DEFAULTS, iterations: 8192, cache: key, strategy, rng: createRng(17) });
  const first = run(s);
  const child = rule.apply(s, grid, first.children[0]!.move);
  const next = rule.apply(child, grid, rule.legal(child, grid)[0]!);
  const result = run(next);
  expect(result.reused).toBeGreaterThan(0);
  expect(result.children.reduce((n, c) => n + c.visits, 0)).toBe(8192);
  for (const child of result.children) expect(rule.legal(next, grid)).toContainEqual(child.move);
  expect(run(s).reused).toBe(0);
  expect(run(next, cache, 'classic').reused).toBe(0);
  run(s);
  expect(run(next, {}).reused).toBe(0);
});
