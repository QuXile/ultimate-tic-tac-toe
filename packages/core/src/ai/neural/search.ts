import { cellIndex } from '../../grid';
import type { Rule } from '../../rule';
import type { Move, Rng } from '../../types';
import { softmaxSelect } from '../util';
import { graphEncoder, type GameGraph, type Position, type Predictor } from './graph';

interface Node {
  moves: readonly Move[];
  priors?: number[];
  children: (Node | undefined)[];
  visits: number;
  total: number;
  draws: number;
  proof?: number;
}

interface Options {
  limit: number;
  timeLimitMs: number;
  exploration: number;
  temperature: number;
  rng: Rng;
  mode: 'policy' | 'puct' | 'evaluate';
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

export async function infer(predict: Predictor, graph: GameGraph) {
  const { wdl, policy } = await predict(graph);
  if (!valid(wdl, 3) || policy !== undefined && !valid(policy, graph.cells.length)) {
    throw new Error('模型输出无效，请更换模型。');
  }
  const probabilities = softmax([...wdl]) as [number, number, number];
  return { policy, probabilities };
}

function shuffled(moves: readonly Move[], rng: Rng) {
  const order = moves.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function select(node: Node, exploration: number) {
  // 纯价值模型先按随机顺序逐个尝试，避免小预算下偏向低编号。
  if (!node.priors && node.visits <= node.moves.length) return node.visits - 1;
  let index = -1;
  let best = -Infinity;
  const scale = exploration * Math.sqrt(node.visits);
  for (let i = 0; i < node.moves.length; i++) {
    const child = node.children[i];
    if (child?.proof !== undefined) continue;
    const q = child ? -child.total / child.visits : 0;
    const prior = node.priors?.[i] ?? 1 / node.moves.length;
    const score = q + scale * prior / (1 + (child?.visits ?? 0));
    if (score > best) {
      best = score;
      index = i;
    }
  }
  return index;
}

export async function neuralSearch<S extends Position>(
  rule: Rule<S>, initial: S, predict: Predictor, options: Options, encode = graphEncoder(initial),
) {
  const { grid } = initial;
  const { mode, timeLimitMs, exploration, temperature, rng } = options;
  const limit = mode === 'policy' ? 1 : options.limit;
  const started = performance.now();
  let predictions = 0;

  async function expand(state: S): Promise<Node> {
    const outcome = rule.outcome(state, grid);
    if (outcome) {
      const proof = outcome.kind === 'win' ? (outcome.winner === state.current ? 1 : -1) : 0;
      return { proof, moves: [], children: [], visits: 1, total: proof, draws: +(proof === 0) };
    }
    const legal = rule.legal(state, grid);
    const { policy, probabilities: [win, draw, loss] } = await infer(predict, encode(state, legal));
    predictions++;
    if (!policy && mode === 'policy') throw new Error('纯价值模型不支持直接选点，请改用引导搜索。');
    const priors = policy && softmax(legal.map(m => policy[cellIndex(grid, m.board, m.cell)]!));
    const moves = policy ? legal : shuffled(legal, rng);
    return { moves, priors, children: [], visits: 1, total: win - loss, draws: draw };
  }

  // 每个节点的价值属于该节点的行棋方。只有规则结算的结果能证明胜负。
  async function visit(node: Node, state: S): Promise<{ value: number; draw: number }> {
    const index = select(node, exploration);
    const next = rule.apply(state, grid, node.moves[index]!);
    let child = node.children[index];
    let leaf;
    if (child) leaf = await visit(child, next);
    else {
      child = node.children[index] = await expand(next);
      leaf = { value: child.total, draw: child.draws };
    }
    if (child.proof === -1) node.proof = 1;
    else if (child.proof !== undefined && node.moves.every((_, i) => node.children[i]?.proof !== undefined)) {
      node.proof = node.children.some(c => c?.proof === 0) ? 0 : -1;
    }
    const value = node.proof ?? -leaf.value;
    const draw = node.proof === undefined ? leaf.draw : +(node.proof === 0);
    node.visits++;
    node.total += value;
    node.draws += draw;
    return { value, draw };
  }

  const root = await expand(initial);
  if (!root.moves.length) throw new Error('本局已结束。');
  while ((mode === 'evaluate' || root.moves.length > 1) && root.proof === undefined && root.visits < limit &&
    (!timeLimitMs || performance.now() - started < timeLimitMs)) {
    await visit(root, initial);
  }

  const choices = root.moves.map((_, i) => i).filter(i => {
    const proof = root.children[i]?.proof;
    return root.proof === undefined ? proof !== 1 : proof === -root.proof;
  });
  // 访问数相同时，双头模型比较策略先验，纯价值模型比较从本方看的一手得分。
  const ranks = choices.map(i => {
    const child = root.children[i];
    if (root.priors) return (child?.visits ?? 0) + root.priors[i]! * 0.5;
    return child ? child.visits + (1 - child.total / child.visits) * 0.25 : 0;
  });
  const pick = softmaxSelect(choices, temperature && ranks.some(Boolean) ? ranks.map(Math.log) : ranks, temperature, rng);
  const draw = root.proof === undefined ? root.draws / root.visits : +(root.proof === 0);
  const advantage = (root.proof ?? root.total / root.visits) * (initial.current === 0 ? 1 : -1);
  const x = Math.max(0, Math.min(1 - draw, (1 - draw + advantage) / 2));
  return {
    move: root.moves[pick]!, visits: root.visits, predictions, elapsed: performance.now() - started,
    probabilities: [x, draw, 1 - draw - x] as const, proven: root.proof !== undefined,
  };
}
