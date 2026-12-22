import { EMPTY, cellIndex, inGrid, markOf, moveAt } from '../grid';
import type { BoardId, Grid } from '../grid';
import { asBoardId, asCellId } from '../types';
import type { Mark, Move, Player } from '../types';
import { lockOf, playableAt } from './locking';
import type { LockedState, MechState } from './locking';
import type { LockRoute } from './settings';

export function nextBoardAfter(
  state: LockedState,
  grid: Grid,
  target: BoardId,
  route: LockRoute,
): BoardId | null {
  return route === 'end' || playableAt(state, grid, target) ? target : null;
}

export function placeMark(
  state: MechState & { cells: Mark[]; current: Player }, grid: Grid, move: Move,
): Mark[] {
  const { board, cell } = move;
  if (!inGrid(grid, board, cell)) throw new Error('这一格不在棋盘上。');
  if (state.opening) {
    if (!state.opening.some(m => m.board === board && m.cell === cell)) throw new Error('第一步不能落在这里。');
  } else if (state.nextBoard !== null && state.nextBoard !== board) {
    throw new Error(`下一步要落在第 ${state.nextBoard + 1} 宫。`);
  }
  const index = cellIndex(grid, board, cell);
  if (state.cells[index] !== EMPTY) throw new Error('这一格已有棋子。');
  if (state.lockWhen !== 'never' && lockOf(state.cells, grid, board, state.lockWhen, state.owners)) {
    throw new Error(`第 ${board + 1} 宫现在不能落子。`);
  }
  const cells = state.cells.slice();
  cells[index] = markOf(state.current);
  return cells;
}

export function onlyBoardOf(opening: readonly Move[] | null): BoardId | null {
  const board = opening?.[0]?.board;
  return board !== undefined && opening!.every(move => move.board === board) ? board : null;
}

export function legalMoves(state: MechState, grid: Grid): readonly Move[] {
  // opening 只存在于空盘，第一手之后即移除。
  if (state.opening) return state.opening;
  const { nextBoard, cells, lockWhen } = state;
  const end = nextBoard === null ? grid.boards : nextBoard + 1;
  const moves: Move[] = [];
  for (let b = nextBoard ?? 0; b < end; b++) {
    const board = asBoardId(b);
    if (lockWhen !== 'never' && lockOf(cells, grid, board, lockWhen, state.owners)) continue;
    const base = b * grid.cells;
    for (let c = 0; c < grid.cells; c++) {
      if (cells[base + c] === EMPTY) moves.push(moveAt(board, asCellId(c)));
    }
  }
  return moves;
}

export function hasAnyMove(state: MechState, grid: Grid): boolean {
  if (state.opening) return state.opening.length > 0;
  if (state.nextBoard !== null) return playableAt(state, grid, asBoardId(state.nextBoard));
  for (let b = 0; b < grid.boards; b++) if (playableAt(state, grid, asBoardId(b))) return true;
  return false;
}
