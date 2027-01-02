import { cellIndex } from '../../grid';
import { symmetricPositions, symmetryMask } from '../../mechanics/symmetry';
import type { Rule } from '../../rule';
import type { Rng } from '../../types';
import { moveOf, type Position } from '../../engine';
import { continuation, neuralCandidates, readDistance, withSearchEngine, type BranchState } from '../wasm';
import { searchControl } from '../util';
import { graphEncoder, type GameGraph, type Predictor } from './graph';

interface Options {
  cache?: object;
  limit: number;
  timeLimitMs: number;
  exploration: number;
  temperature: number;
  rng: Rng;
  mode: 'policy' | 'puct' | 'evaluate';
  initialPrediction?: Awaited<ReturnType<typeof infer>>;
  probe?: number;
  distances?: boolean;
}

function rates(data: Float64Array, current: number) {
  const advantage = data[3]! * (current ? -1 : 1), draw = data[4]!;
  const x = Math.max(0, Math.min(1 - draw, (1 - draw + advantage) / 2));
  return [x, draw, 1 - draw - x] as const;
}

function softmax(logits: number[]) {
  const max = Math.max(...logits);
  const weights = logits.map(value => Math.exp(value - max));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map(value => value / sum);
}

function valid(output: Float32Array, size: number) {
  return output instanceof Float32Array && output.length === size && output.every(Number.isFinite);
}

export async function infer(predict: Predictor, graph: GameGraph, output: 'legal' | 'value' = 'legal') {
  searchControl.check();
  const { wdl, policy } = await predict(graph, output);
  if (!valid(wdl, 3) || policy !== undefined && !valid(policy, graph.cells.length)) {
    throw new Error('模型输出无效，请更换模型。');
  }
  const probabilities = softmax([...wdl]) as [number, number, number];
  return { policy, probabilities };
}

// 只共享模型输出。每个走法在搜索树中仍有自己的统计和证明。
function symmetricPredictions(initial: Position) {
  const mask = symmetryMask(initial);
  if (mask === 1) return;
  const { grid } = initial, n = grid.cells;
  const maps = Array.from({ length: n * n }, (_, i) =>
    symmetricPositions(grid, Math.floor(i / n), i % n).filter((_, t) => mask & (1 << t)));
  // 只记将当前路径映至字典序最小走法的变换，下一层只需比较最后一手。
  const variants = [(1 << maps[0]!.length) - 1], groups = [0], history = [-1];
  const seen = new Map<number, { slot: number; result: Awaited<ReturnType<typeof infer>> }>();
  function matches(a: number, b: number, t: number) {
    for (; a >= 0; a = history[a >> 10]!, b = history[b >> 10]!)
      if (maps[a & 1023]![t] !== (b & 1023)) return false;
    return true;
  }
  return (edge: number, analyze: () => ReturnType<typeof infer>) => {
    const parent = edge >> 10, images = maps[edge & 1023]!, slot = history.length;
    let low = maps.length, keep = 0;
    for (let t = 0; t < images.length; ++t) if (variants[parent]! & (1 << t)) {
      if (images[t]! < low) { low = images[t]!; keep = 0; }
      if (images[t] === low) keep |= 1 << t;
    }
    const key = groups[parent]! * 1024 + low;
    const hit = seen.get(key);
    variants.push(keep);
    groups.push(hit?.slot ?? slot);
    history.push(edge);
    if (hit) {
      const { probabilities, policy } = hit.result;
      if (!policy) return hit.result;
      const t = images.findIndex((_, t) => matches(edge, history[hit.slot]!, t));
      if (t < 0) throw Error('未找到对称走法');
      const rotated = new Float32Array(maps.length);
      for (let i = 0; i < rotated.length; ++i) rotated[i] = policy[maps[i]![t]!]!;
      return { probabilities, policy: rotated };
    }
    return analyze().then(result => {
      seen.set(key, { slot, result });
      return result;
    });
  };
}

export async function neuralSearch(
  rule: Rule, initial: Position, predict: Predictor, options: Options, encode = graphEncoder(initial),
) {
  const { grid } = initial;
  if (rule.outcome(initial, grid)) throw new Error('本局已结束。');
  const { mode, timeLimitMs, exploration, temperature, rng } = options;
  const limit = mode === 'policy' ? 1 : options.limit;
  return withSearchEngine(async engine => {
    const seed = rng.snapshot?.() ?? rng.int(2 ** 32);
    const started = performance.now();
    const states: BranchState[] = [];
    // 大树每四手保留一个已展开的父局面，其余只存路径。恢复父局面最多重放三手。
    function replay(state: BranchState): Position {
      return 'parent' in state ? rule.apply(replay(state.parent), grid, state.move) : state;
    }
    const path = continuation(engine, initial, 'puct', mode === 'puct' ? options.cache : undefined, states);
    let next = engine.neuralStart(seed, path, exploration, limit);
    if (next === -2) throw new Error('搜索内存不足。');
    let reused = 0;
    if (next === -3) states.length = 0;
    else {
      const map = new Int32Array(engine.memory.buffer, engine.neuralRemap(), states.length + 2);
      reused = map[0]!;
      const kept = map[1]!;
      for (let i = 0; i < kept; ++i) states[i] = states[map[2 + i]!]!;
      states.length = kept;
      states[0] = initial;
    }
    const share = predict.symmetric && next === -3 && !initial.ply && limit >= 4
      ? symmetricPredictions(initial) : undefined;
    const previous = states.length;
    const root = mode === 'evaluate' ? options.initialPrediction : undefined;
    let dual = !!root?.policy;
    let probe: ReturnType<typeof rates> | undefined;
    let predictions = 0;
    let nodes: Float32Array | undefined;
    for (let visit = reused + 1; next !== -1; ++visit) {
      const slot = next >> 10;
      const move = next === -3 ? undefined : moveOf(next & 1023, grid.cells);
      let state = initial;
      if (move) {
        const parent = replay(states[slot]!);
        if (parent.ply % 4 === 0) states[slot] = parent;
        state = rule.apply(parent, grid, move);
      }
      const end = rule.outcome(state, grid);
      let count = !end && mode !== 'policy' && state.ply ? neuralCandidates(engine, state, !dual) : 0;
      let value = 0, draw = 0, hasPrior = false;
      if (end) {
        if (end.kind === 'win') value = end.winner === state.current ? 1 : -1;
        else draw = 1;
      } else if (count >= 0 || next === -3) {
        // 能一步胜的非根节点直接回传证明；根节点仍按策略在胜着中选点。
        const legal = count ? undefined : rule.legal(state, grid);
        const analyze = () => {
          ++predictions;
          const graph = encode(state, legal ?? rule.legal(state, grid), nodes);
          nodes = graph.nodes;
          return infer(predict, graph);
        };
        const { policy, probabilities } = next === -3 && root ? root
          : await (share && next >= 0 ? share(next, analyze) : analyze());
        searchControl.check();
        if (!policy && mode === 'policy') throw new Error('纯价值模型不支持直接选点，请改用引导搜索。');
        states.push(move && limit >= 512 ? { parent: states[slot]!, move } : state);
        // 模型读取完整合法格。搜索只展开攻防筛选后的候选，纯价值模型沿用引擎先验。
        dual = !!policy;
        hasPrior = dual || !!count;
        if (legal) {
          count = legal.length;
          const moves = new Int32Array(engine.memory.buffer, engine.neuralMoves(), count);
          for (let i = 0; i < count; ++i) moves[i] = cellIndex(grid, legal[i]!.board, legal[i]!.cell);
        }
        if (policy) new Float32Array(engine.memory.buffer, engine.neuralPolicy(), policy.length).set(policy);
        value = probabilities[0] - probabilities[2];
        draw = probabilities[1];
      }
      const more = visit < limit && (!timeLimitMs || performance.now() - started < timeLimitMs);
      next = engine.neuralVisit(count, +hasPrior, value, draw, exploration, +more, +(mode === 'evaluate'));
      if (next === -2) throw new Error('搜索内存不足，请降低访问次数。');
      if (visit === options.probe && next !== -1) {
        probe = rates(new Float64Array(engine.memory.buffer, engine.neuralRead(), 6), initial.current);
      }
    }
    const data = new Float64Array(engine.memory.buffer, engine.neuralFinish(temperature), 6);
    rng.restore?.(data[5]!);
    const probabilities = rates(data, initial.current);
    const measure = data[2] && mode === 'evaluate' && options.distances !== false;
    if (measure) engine.neuralSteps();
    const steps = measure ? readDistance(engine) : undefined;
    if (options.probe && !probe && (data[2] || data[1] === options.probe)) probe = probabilities;
    return {
      move: moveOf(data[0]!, grid.cells), visits: data[1]!, reused, predictions,
      shared: states.length - previous - predictions - Number(!!root),
      elapsed: performance.now() - started, probabilities, probe, steps, proven: !!data[2],
    };
  });
}
