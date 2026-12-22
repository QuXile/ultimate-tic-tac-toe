import { asBoardId, cellIndex, flatLineTable, linesOf, markOf, MAX_SIDE } from '../../grid';
import { playableAt } from '../../mechanics';
import type { ScoringState, StandardState } from '../../rules';
import { other, type Move } from '../../types';

export type Position = StandardState | ScoringState;
export const GRAPH_WIDTH = 40;

export interface GameGraph {
  readonly nodes: Float32Array;
  readonly edges: Int32Array;
  readonly cells: Int32Array;
}

export type Predictor = (graph: GameGraph) => Promise<{ wdl: Float32Array; policy?: Float32Array }>;

// 节点顺序及特征列属于模型接口，见 docs/gnn-plan.md。
export function graphEncoder(initial: Position) {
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
  const scoring = 'scores' in initial;
  const cross = scoring && initial.crossLines;
  if (cross) {
    const { slots } = flatLineTable(grid);
    for (let i = 0; i < slots.length; i += k) {
      if (Math.floor(slots[i]! / cells) === Math.floor(slots[i + k - 1]! / cells)) continue;
      const row = node(3);
      for (let j = i; j < i + k; j++) link(slots[j]!, row, 4);
    }
  }
  const maxScore = scoring ? types.length - count - boards : boards;
  if (!scoring && !initial.target) {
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

  return (state: Position, legal: readonly Move[]): GameGraph => {
    const nodes = base.slice();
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
      const owner = state.owners?.[b];
      if (owner != null) {
        nodes[at + (owner === me ? 8 : 9)] = 1;
        owned[owner]!++;
      }
      nodes[at + 11] = +!playableAt(state, grid, asBoardId(b));
      nodes[at + 12] = +(state.nextBoard === b);
    }
    for (const { board, cell } of legal) {
      nodes[cellIndex(grid, board, cell) * GRAPH_WIDTH + 10] = 1;
      nodes[(count + board) * GRAPH_WIDTH + 10] = 1;
    }

    const points = 'scores' in state ? state.scores : owned;
    const target = 'target' in state ? state.target ?? 0 : 0;
    const last = 'lastClaim' in state ? state.lastClaim : null;
    const tie = 'tieBreak' in state ? state.tieBreak : null;
    nodes.set([
      +(me === 0), +(!scoring && !target), +(target > 0), +scoring,
      cols / MAX_SIDE, rows / MAX_SIDE, k / MAX_SIDE,
      +(state.lockWhen === 'line'), +(state.lockWhen === 'anyStuck'),
      +(state.lockWhen === 'bothStuck'), +(state.lockWhen === 'never'),
      +(state.lockRoute === 'end'), +cross, target / boards, +('race' in state && state.race),
      +(last === me), +(last === them),
      +(tie === 'moves'), +(tie === 'first'), +(tie === 'second'), +(tie === 'none'),
      points[me]! / maxScore, points[them]! / maxScore, moves[me]! / count, moves[them]! / count,
      +(state.nextBoard === null), +(state.opening !== null),
    ], global * GRAPH_WIDTH + 13);
    return { nodes, edges, cells: indices };
  };
}
