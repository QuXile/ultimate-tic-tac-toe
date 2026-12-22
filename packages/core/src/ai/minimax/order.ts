import { asBoardId, hasLineThrough, isBoardFull, markOf } from '../../grid';
import type { Grid } from '../../grid';
import { lockOf } from '../../mechanics';
import type { Mark, Move, Player } from '../../types';
import type { ScoringState } from '../../rules';
import { orderedBy, other } from './shared';
import type { Tactics } from './tactics';

const PRIORITY_FORCE_END = 1100; // 送对手去满宫 → 直接终局，最先评估
const PRIORITY_WIN = 1000; // 当前宫内立即成线得分
const PRIORITY_BLOCK = -800; // 避免送对手去他已有 k-1 子的宫

function sendsToDeadBoard(tactics: Tactics, state: ScoringState, grid: Grid, move: Move, player: Player): boolean {
  const target = state.routes[move.cell]!;
  if (target !== move.board) {
    return !(tactics.playable & (1 << target));
  }
  const base = target * grid.cells;
  if (state.lockWhen === 'never') {
    for (let i = 0; i < grid.cells; i++) {
      if (i !== move.cell && state.cells[base + i] === 0) return false;
    }
    return true;
  }
  const placed: Mark[] = state.cells.slice(base, base + grid.cells);
  placed[move.cell] = markOf(player);
  const first = asBoardId(0);
  return lockOf(placed, grid, first, state.lockWhen) || isBoardFull(placed, grid, first);
}

function movePriority(
  state: ScoringState,
  grid: Grid,
  move: Move,
  player: Player,
  preferEnd: boolean,
  tactics: Tactics,
): number {
  if (preferEnd && sendsToDeadBoard(tactics, state, grid, move, player)) return PRIORITY_FORCE_END;
  const completes = state.crossLines
    ? hasLineThrough(state.cells, grid, move.board, move.cell, player, true)
    : tactics.wins[player][move.board]! & (1 << move.cell);
  if (completes) return PRIORITY_WIN;
  if (tactics.wins[other(player)][state.routes[move.cell]!]) return PRIORITY_BLOCK;
  return tactics.position[move.cell]!;
}

export function orderMoves(
  state: ScoringState,
  grid: Grid,
  player: Player,
  moves: readonly Move[],
  hint: Move | null,
  tactics: Tactics,
): Move[] {

  const opponent = other(player);
  const preferEnd = state.lockRoute === 'end' && (
    state.scores[player] > state.scores[opponent] ||
    (state.tieBreak === 'moves' && state.scores[player] === state.scores[opponent] &&
      state.moveCounts[player] < state.moveCounts[opponent])
  );
  return orderedBy(moves, hint, move => movePriority(state, grid, move, player, preferEnd, tactics));
}
