import {
  ANY_OPENING, DEFAULT_PLAYOUTS, DEFAULT_TIME_LIMIT_MS, createRng, graphEncoder, runSearchWorker, gameRule as rule, presetSettings,
  symmetricPositions,
} from '@uttt/core';
import { models } from '../models/catalog';

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { n: values.length, mean: values.reduce((a, b) => a + b) / values.length, p50: percentile(.5), p95: percentile(.95) };
}

// 前半是原局，后半按相同次序取七种非恒等对称。策略的每个分数随落点一起变换。
function parity(cases, outputs, key, images) {
  const half = cases.length / 2;
  if (!Number.isInteger(half)) throw Error('对照文件缺少配对局面');
  const errors = [0, 0];
  let d4Difference = 0;
  for (const [i, actual] of outputs.entries()) {
    const expected = cases[i][key];
    if (expected?.length !== actual.length) throw Error(`第 ${i + 1} 个局面的 ${key} 维度不符`);
    const part = Number(i >= half);
    for (let j = 0; j < actual.length; j++) {
      errors[part] = Math.max(errors[part], Math.abs(actual[j] - expected[j]));
      if (part) {
        const dest = images ? images[j][(i - half) % 7 + 1] : j;
        d4Difference = Math.max(d4Difference, Math.abs(actual[dest] - outputs[i - half][j]));
      }
    }
  }
  if (![...errors, d4Difference].every(Number.isFinite)) throw Error(`${key} 对照数据无效`);
  return { originalMax: errors[0], rotatedMax: errors[1], d4Difference };
}

export function evaluator(load, settings) {
  // 在工作线程内部计时，剔除线程间消息往返，保留实际评估入口的构图和视角转换。
  let dispatch, reply;
  runSearchWorker({
    addEventListener: (_, listener) => { dispatch = listener; },
    postMessage: message => { reply = message; },
  }, load);
  return async (state, budget, rngSeed = 137) => {
    const request = { settings, state, budget, rngSeed };
    await dispatch({ data: { id: 1, ruleId: rule.meta.id, request } });
    if (reply.error || reply.result.decided) throw Error(reply.error ?? '校验集包含终局');
    return reply.result;
  };
}

export async function measure(load, model, cases) {
  const entry = models.find(m => m.id === model);
  const scoring = entry?.verified.includes('scoring-default') || entry?.experimental.includes('scoring-default');
  const settings = { ...presetSettings(scoring ? 'scoring-default' : 'standard-default'), ...ANY_OPENING };
  const root = rule.create(settings);
  const { grid } = root;
  const openings = rule.symmetryGroups(root, grid, rule.legal(root, grid)).map(([m]) => rule.apply(root, grid, m));
  const rng = createRng(246);
  const states = cases.length ? cases.map(({ moves }) => moves.reduce((s, m) =>
    rule.apply(s, grid, { board: Math.floor(m / 9), cell: m % 9 }), root)) : Array.from({ length: 256 }, (_, i) => {
    let s = root;
    for (let j = 0; j < i % 60; j++) {
      const legal = rule.legal(s, grid);
      const next = rule.apply(s, grid, legal[rng.int(legal.length)]);
      if (rule.outcome(next, grid)) break;
      s = next;
    }
    return s;
  });

  const run = evaluator(load, settings);
  function evaluate(state, mode = 'value', rngSeed) {
    const budget = mode === 'mcts'
      ? { playouts: DEFAULT_PLAYOUTS, timeLimitMs: DEFAULT_TIME_LIMIT_MS }
      : { neural: { model, mode, visits: 128, exploration: 1.5 }, timeLimitMs: 350 };
    return run(state, budget, rngSeed);
  }
  const begin = performance.now();
  const predict = await load(model, rule, settings);
  const loadMs = performance.now() - begin;
  const encode = graphEncoder(root);
  const graphs = states.slice(0, 256).map(state => encode(state, rule.legal(state, grid)));
  const first = performance.now();
  const dual = !!(await predict(graphs[0])).policy;
  const firstMs = performance.now() - first;
  const warm = performance.now();
  for (let i = 0; i < 20; i++) await evaluate(states[i % states.length]);
  const warm20Ms = performance.now() - warm;
  const raw = [], full = [], heat = [];
  for (const graph of graphs) {
    const t = performance.now();
    await predict(graph);
    raw.push(performance.now() - t);
  }
  const values = [], policies = [];
  for (const state of states) {
    const t = performance.now();
    const { probabilities } = await evaluate(state);
    full.push(performance.now() - t);
    values.push(state.current === 1 ? probabilities.reverse() : probabilities);
    if (dual) {
      const legal = rule.legal(state, grid);
      const graph = encode(state, legal);
      const { wdl, policy } = await predict(graph);
      const used = await predict(graph, 'legal');
      if (wdl.some((x, i) => Math.abs(used.wdl[i] - x) > 1e-4) || legal.some(({ board, cell }) => {
        const i = board * grid.cells + cell;
        return Math.abs(policy[i] - used.policy[i]) > 1e-4;
      })) throw Error('搜索与完整推理的结果不符');
      policies.push(policy);
    }
  }
  const check = cases.length ? { n: cases.length, ...parity(cases, values, 'probs') } : null;
  const direct = [];
  if (dual) {
    if (check) {
      const images = Array.from(graphs[0].cells, i => symmetricPositions(grid, Math.floor(i / 9), i % 9));
      check.policy = parity(cases, policies, 'policy', images);
    }
    const ai = rule.ais.find(a => a.id === 'gnn').create({ model, mode: 'policy', temperature: 0 },
      { loadModel: id => load(id, rule, settings) });
    for (const [i, state] of states.slice(0, graphs.length).entries()) {
      const t = performance.now();
      const move = await ai.selectMove(state, state.current);
      direct.push(performance.now() - t);
      const legal = rule.legal(state, grid).map(m => m.board * 9 + m.cell);
      const pick = move.board * 9 + move.cell;
      if (!legal.includes(pick) || legal.some(j => policies[i][j] > policies[i][pick] + 1e-4)) {
        throw Error(`第 ${i + 1} 个局面的直接选点与合法策略分数不符`);
      }
    }
  }
  for (let i = 0; i < 10; i++) {
    const t = performance.now();
    for (const state of openings) await evaluate(state);
    heat.push(performance.now() - t);
  }
  const { visits, elapsedMs } = await evaluate(root, 'puct');
  for (let i = 0; i < 20; i++) await evaluate(states[i % states.length], 'mcts', 1024 + i);
  const mcts = [];
  let truncated = 0;
  for (let i = 0; i < graphs.length; i++) {
    const t = performance.now();
    const result = await evaluate(states[i], 'mcts', 137 + i);
    mcts.push(performance.now() - t);
    if (result.truncated) truncated++;
  }
  return {
    loadMs, firstMs, warm20Ms, modelMs: stats(raw), evaluationMs: stats(full),
    matched: { valueMs: stats(full.slice(0, graphs.length)), ...(dual && { policyMs: stats(direct) }), mctsMs: stats(mcts), truncated },
    openings: openings.length, heatmapMs: stats(heat), emptyPuct: { visits, elapsedMs },
    parity: check,
  };
}
