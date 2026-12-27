import { Field, MARKS, OWNERS, moveOf, outcomes, writeOpening, type Position } from '../engine';
import { inGrid, resolveGrid, type Grid } from '../grid';
import type { Mark, Move, Player } from '../types';
import { END_REASONS } from './access';
import { METRIC_KEYS } from './goals';
import { rulesKernel } from './kernel';
import { symmetryGroups } from './symmetry';

export function startBoard(n: number, moves: readonly Move[] | null) {
  const kernel = rulesKernel();
  kernel.state = undefined;
  const { engine, input } = kernel;
  writeOpening(input, n, moves);
  const board = engine.start(n);
  return board === n ? null : board;
}

function legal(state: Position, grid: Grid) {
  const { engine, output } = rulesKernel(state);
  const count = engine.legal();
  const moves = new Array<Move>(count);
  for (let i = 0; i < count; ++i) moves[i] = moveOf(output[i]!, grid.cells);
  return moves;
}

function apply(state: Position, grid: Grid, { board, cell }: Move): Position {
  if (!inGrid(grid, board, cell)) throw new Error('这一格不在棋盘上。');
  const kernel = rulesKernel(state);
  const { engine, input, output } = kernel;
  const result = engine.play(board, cell);
  if (result < 0) throw new Error([
    '', '这一格不在棋盘上。', '对局已结束。', '首步不能落在这里。',
    `下一步要落在第 ${state.nextBoard! + 1} 宫。`, '这一格已有棋子。', `第 ${board + 1} 宫现在不能落子。`,
  ][-result]);

  const cells = state.cells.slice();
  const m = board * grid.cells + cell;
  cells[m] = input[MARKS + m] as Mark;
  const next = {
    grid, cells, current: input[Field.Side] as Player, ply: input[Field.Ply]!, opening: null,
    routes: state.routes, nextBoard: input[Field.Next] === grid.cells ? null : input[Field.Next]!,
    ban: state.ban, unavailable: state.unavailable, filled: state.filled | output[0]!,
    open: [input[Field.OpenX]!, input[Field.OpenO]!] as const, settled: outcomes[result] ?? null,
  };
  const value = input[OWNERS + board]!;
  const owner = value ? value - 1 as Player : null;
  let owners = state.owners;
  if (owners[board] !== owner) {
    const updated = owners.slice();
    updated[board] = owner;
    owners = updated;
  }
  return kernel.state = {
    ...next, owners, goals: state.goals,
    scores: [input[Field.X]!, input[Field.O]!],
    local: [input[Field.LocalX]!, input[Field.LocalO]!],
    spanning: [input[Field.CrossX]!, input[Field.CrossO]!],
    end: END_REASONS[output[1]!]!, decision: METRIC_KEYS[output[2]! - 1] ?? null,
    lastClaim: input[Field.Last]! < 0 ? null : input[Field.Last] as Player,
  };
}

export const commonRules = {
  grid: resolveGrid,
  current: (s: Position) => s.current,
  legal, apply, symmetryGroups,
  outcome: (s: Position) => s.settled,
  maxMoves: (s: Position, grid: Grid) => s.goals.limit || grid.boards * grid.cells,
  movesPlayed: (s: Position) => s.ply,
};
