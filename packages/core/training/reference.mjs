import { buildSync } from 'esbuild';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { searchDefines } from '../native/bundle.js';
import graph from './graph.json' with { type: 'json' };

export function coreModule() {
  const bundle = buildSync({
    stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `
      import { enableSearch } from './ai/wasm';
      enableSearch();
      export * from './index';
      export { symmetryMask } from './mechanics/symmetry';
      export { REQUEST_WORDS, MARKS, writePosition } from './engine';
      export { writeSearch, tacticalMoves, Reply, REPLY_WORDS, readChoices } from './ai/wasm';
    ` },
    bundle: true, platform: 'node', format: 'esm', write: false, define: searchDefines,
  });
  return 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
}

export function workerCount() {
  const n = Number(process.env.UTTT_WORKERS ?? Math.max(1, availableParallelism() - 2));
  if (!Number.isSafeInteger(n) || n < 1) throw Error('UTTT_WORKERS 需为正整数');
  return n;
}

export async function pool(file, count, workerData, take, save) {
  const workers = [];
  try {
    await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
      const first = take();
      if (first === undefined) return resolve();
      const worker = new Worker(file, { workerData });
      workers.push(worker);
      worker.on('error', reject);
      worker.on('exit', code => reject(new Error('采集线程意外退出 ' + code)));
      worker.on('message', row => {
        try {
          save(row);
          const next = take();
          if (next === undefined) resolve();
          else worker.postMessage(next);
        } catch (error) { reject(error); }
      });
      worker.postMessage(first);
    })));
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

export function presetMoves(core, preset) {
  const start = core.gameRule.create(core.presetSettings(preset));
  return core.gameRule.legal(start, start.grid).map(m => m.board * start.grid.cells + m.cell);
}

export function reference(core, { plan, search } = {}) {
  const { createRng, symmetricPositions } = core;
  const rule = core.gameRule;
  const preset = Object.values(graph.rules).find(r => r.corpus === plan?.rule)?.preset ?? plan?.rule ?? graph.rules.standard.preset;
  const initial = rule.create({ ...core.presetSettings(preset), ...core.ANY_OPENING, ...plan?.settings }), { grid } = initial;
  const n = grid.cells;
  const moves = Array.from({ length: n * n }, (_, i) => ({ board: Math.floor(i / n), cell: i % n }));
  const id = m => m.board * n + m.cell;
  const images = moves.map(m => symmetricPositions(grid, m.board, m.cell));
  const mask = core.symmetryMask(initial);
  const transforms = images[0].map((_, j) => images.map(row => row[j]))
    .filter((_, j) => mask & (1 << j));
  const inverse = transforms.map(map => {
    const ids = new Uint16Array(map.length);
    map.forEach((to, from) => { ids[to] = from; });
    return ids;
  });
  const factories = ['minimax', 'mcts'].map(key => rule.ais.find(a => a.id === key));
  const apply = (state, i) => rule.apply(state, grid, moves[i]);
  function advance(state, i) {
    if (!Number.isInteger(i) || !moves[i]) throw Error('非法落子 ' + i);
    return apply(state, i);
  }

  // 固定工作量、零温度的 Minimax 在相同朝向下是确定的。只缓存常见的前几手。
  const openings = new Map();
  async function choose(oriented, engine, rng, depth, iterations) {
    const key = !engine && oriented.ply < 8
      ? [depth, oriented.nextBoard, oriented.lastClaim, oriented.owners, oriented.cells.join('')].join(':') : null;
    if (key && openings.has(key)) return openings.get(key);
    let move;
    if (search) {
      move = await search(oriented, engine, rng, depth, iterations, undefined, plan?.strategy);
    } else {
      const ai = factories[engine].create({ budget: 'work', temperature: 0, exploration: plan?.exploration ?? 0.56,
        depth, nodeLimit: 0, iterations, strategy: plan?.strategy }, undefined, rng);
      move = id(ai.selectMove(oriented, oriented.current));
    }
    if (key && openings.size < 16384) openings.set(key, move);
    return move;
  }

  async function play(prefix, seed, budget, side, opponent) {
    const path = [...prefix], start = path.length;
    let state = path.reduce(advance, initial);
    const views = Array(transforms.length).fill(initial);
    function oriented(turn) {
      if (!turn) return state;
      let s = views[turn];
      for (let i = s.ply; i < path.length; ++i) s = apply(s, transforms[turn][path[i]]);
      return views[turn] = s;
    }
    const streams = [createRng(seed), createRng(seed ^ 0x85ebca6b)];
    const selection = createRng(seed ^ 0x9e3779b9);
    let engines = '', result;
    while (!(result = rule.outcome(state, grid))) {
      const policy = opponent && state.current !== side ? opponent : budget;
      const engine = policy.engine ?? (side !== undefined && !opponent
        ? state.current ^ side : Number(selection.next() >= (policy.minimaxChance ?? .5)));
      const { depth, iterations } = path.length >= policy.after ? policy.late : policy;
      const rng = createRng(streams[engine].int(2 ** 32));
      const turn = rng.int(transforms.length);
      const legal = rule.legal(state, grid);
      const next = legal.length === 1 ? id(legal[0]) : inverse[turn][await choose(oriented(turn), engine, rng, depth, iterations)];
      if (!legal.some(m => id(m) === next)) throw Error('非法落子 ' + next);
      state = apply(state, next);
      path.push(next);
      engines += engine;
    }
    if (!engines) throw Error('起点已经结算');
    const family = transforms.map(map => path.slice(0, 6).map(i => map[i]).join('.')).sort()[0];
    const winner = result.kind === 'win' ? result.winner : 2;
    const row = { seed, start, moves: path, engines, family, winner };
    if (plan?.strategy === 'cross') Object.assign(row, { local: state.local, spanning: state.spanning });
    return row;
  }
  return { rule, initial, grid, id, maps: transforms, advance, play };
}
