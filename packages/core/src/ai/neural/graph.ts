import graph from '../../../training/graph.json' with { type: 'json' };
import { searchProfile } from '../strategy';
import { cellIndex, flatLineTable, linesOf, markOf, MAX_SIDE } from '../../grid';
import type { Position } from '../../engine';
import { other, type Move } from '../../types';

export const GRAPH_WIDTH = graph.width;

export interface GameGraph {
  readonly nodes: Float32Array;
  readonly edges: Int32Array;
  readonly cells: Int32Array;
}

// 默认返回完整输出。搜索只读合法走法的策略分数，直接评估只读胜和负。
export interface Predictor {
  (graph: GameGraph, output?: 'legal' | 'value'): Promise<{ wdl: Float32Array; policy?: Float32Array }>;
  readonly symmetric?: boolean;
  readonly kernel?: string;
}

// 节点顺序及特征列属于模型接口，见 docs/models.md。
export function supportsGraph(state: Position, profile = searchProfile(state)) {
  const [x, o] = state.ban;
  if (x !== o || !['line', 'anyStuck', 'bothStuck', 'never'].includes(x)) return false;
  const g = state.goals, { kind, preset } = profile;
  if (preset === graph.rules['line-lead'].preset) return true;
  if (kind === 'points' || kind === 'cross') return g.ranking.length === 1 || g.fallback === 'draw';
  return g.ownership === 'first' && (kind === 'claim' && g.ranking[0] === 'territory' ||
    kind === 'line' && !g.ranking.length);
}

export function graphEncoder(initial: Position) {
  if (!supportsGraph(initial)) throw new Error('当前模型接口无法表示这套落子限制、归属或胜负规则。');
  const { grid, routes } = initial;
  const { cols, rows, k, boards, cells } = grid;
  const count = cells * boards;
  const indices = Int32Array.from({ length: count }, (_, i) => i);
  const links: number[] = [];
  const types: number[] = [];

  function node(kind: number) {
    return types.push(kind) - 1;
  }
  function link(a: number, b: number, kind: number) {
    links.push(a, b, kind, b, a, kind + 1);
  }

  for (let i = 0; i < count; i++) {
    node(0);
    link(i, count + Math.floor(i / cells), 0);
    link(i, count + routes[i % cells]!, 2);
  }
  for (let b = 0; b < boards; b++) node(1);
  const lines = linesOf(grid);
  for (let b = 0; b < boards; b++) {
    for (const line of lines) {
      const row = node(2);
      for (const c of line) link(b * cells + c, row, 4);
    }
  }
  const scoring = initial.goals.ownership === 'none';
  const cross = !!initial.goals.crossK;
  if (cross) {
    const slots = flatLineTable(grid);
    for (let i = 0; i < slots.length; i += k) {
      if (Math.floor(slots[i]! / cells) === Math.floor(slots[i + k - 1]! / cells)) continue;
      const row = node(3);
      for (let j = i; j < i + k; j++) link(slots[j]!, row, 4);
    }
  }
  const maxScore = scoring ? types.length - count - boards : boards;
  if (!scoring && !initial.goals.target) {
    for (const line of lines) {
      const row = node(4);
      for (const b of line) link(count + b, row, 6);
    }
  }
  const global = node(5);
  for (let b = 0; b < boards; b++) link(count + b, global, 8);

  const edges = Int32Array.from(links);
  const base = new Float32Array(types.length * GRAPH_WIDTH);
  for (let i = 0; i < types.length; i++) {
    const at = i * GRAPH_WIDTH;
    base[at + types[i]!] = 1;
    if (i < count + boards) {
      const offset = i % cells;
      base[at + 6] = 2 * (offset % cols) / (cols - 1) - 1;
      base[at + 7] = 2 * Math.floor(offset / cols) / (rows - 1) - 1;
    }
  }

  return (state: Position, legal: readonly Move[], buffer?: Float32Array): GameGraph => {
    const nodes = buffer ?? base.slice();
    if (buffer) nodes.set(base);
    const me = state.current, them = other(me);
    const moves = [0, 0];
    const owned = [0, 0];
    for (let i = 0; i < count; i++) {
      const mark = state.cells[i]!;
      if (!mark) continue;
      nodes[i * GRAPH_WIDTH + (mark === markOf(me) ? 8 : 9)] = 1;
      moves[mark - 1]!++;
    }
    for (let b = 0; b < boards; b++) {
      const at = (count + b) * GRAPH_WIDTH;
      const owner = state.owners[b];
      if (owner != null) {
        nodes[at + (owner === me ? 8 : 9)] = 1;
        owned[owner]!++;
      }
      nodes[at + 11] = +!(state.open[me] & (1 << b));
      nodes[at + 12] = +(state.nextBoard === b);
    }
    for (const { board, cell } of legal) {
      nodes[cellIndex(grid, board, cell) * GRAPH_WIDTH + 10] = 1;
      nodes[(count + board) * GRAPH_WIDTH + 10] = 1;
    }

    const points = scoring ? state.scores : owned;
    const { target, ranking, fallback } = state.goals;
    const last = state.lastClaim;
    // 比宫数的连宫规则也有平分判和位。其他旧连宫模型保持全零。
    const tie = scoring ? (ranking.includes('fewer') ? 'moves' : fallback)
      : state.goals.ownership === 'lead' ? 'draw' : null;
    nodes.set([
      +(me === 0), +(!scoring && !target), +(target > 0), +scoring,
      cols / MAX_SIDE, rows / MAX_SIDE, k / MAX_SIDE,
      +(state.ban[0] === 'line'), +(state.ban[0] === 'anyStuck'),
      +(state.ban[0] === 'bothStuck'), +(state.ban[0] === 'never'),
      +(state.unavailable === 'end'), +cross, target / boards, +ranking.includes('earlier'),
      +(last === me), +(last === them),
      +(tie === 'moves'), +(tie === 'first'), +(tie === 'second'), +(tie === 'draw'),
      points[me]! / maxScore, points[them]! / maxScore, moves[me]! / count, moves[them]! / count,
      +(state.nextBoard === null), +(state.opening !== null),
    ], global * GRAPH_WIDTH + 13);
    return { nodes, edges, cells: indices };
  };
}
