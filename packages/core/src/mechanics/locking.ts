import { isBoardFull, type BoardId, type Grid } from '../grid';
import { lineMasks, type LineMasks } from '../grid/line-masks';
import { asBoardId, type Move } from '../types';
import type { LockRoute, LockWhen } from './settings';

export interface LockedState {
  readonly cells: ArrayLike<number>;
  readonly lockWhen: LockWhen;
  readonly owners?: ArrayLike<number | null>;
}

export interface MechState extends LockedState {
  readonly routes: readonly BoardId[];
  readonly nextBoard: number | null;
  readonly opening: readonly Move[] | null;
  readonly lockRoute: LockRoute;
}

export function stuck({ all: lines, openLines }: LineMasks, first: number, second: number, when: LockWhen): boolean {
  const empty = ~(first | second);
  if (openLines) {
    // 排除对方已占的连线后，还要有空格才能再连成新线。
    const canFirst = openLines[second]! & empty;
    const canSecond = openLines[first]! & empty;
    return when === 'anyStuck' ? !canFirst || !canSecond : !(canFirst | canSecond);
  }
  let canFirst = false;
  let canSecond = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!(line & empty)) continue;
    if (!(line & second)) canFirst = true;
    if (!(line & first)) canSecond = true;
    if (when === 'anyStuck' ? canFirst && canSecond : canFirst || canSecond) return false;
  }
  return true;
}

export function lockOf(
  cells: ArrayLike<number>, grid: Grid, board: BoardId, when: LockWhen, owners?: ArrayLike<number | null>,
): boolean {
  if (when === 'never') return false;
  if (when === 'line' && owners) return owners[board] != null;
  let first = 0;
  let second = 0;
  const base = board * grid.cells;
  for (let c = 0; c < grid.cells; c++) {
    const mark = cells[base + c];
    if (mark === 1) first |= 1 << c;
    else if (mark === 2) second |= 1 << c;
  }
  const table = lineMasks(grid);
  if (when !== 'line') return stuck(table, first, second, when);
  const { all, scores } = table;
  if (scores) return !!(scores[first] || scores[second]);
  for (const line of all) if ((first & line) === line || (second & line) === line) return true;
  return false;
}

export function playableAt(state: LockedState, grid: Grid, board: BoardId): boolean {
  if (!Number.isInteger(board) || board < 0 || board >= grid.boards) return false;
  if (lockOf(state.cells, grid, board, state.lockWhen, state.owners)) return false;
  return !isBoardFull(state.cells, grid, board);
}

export function boardLocks(state: LockedState, grid: Grid): boolean[] {
  const locked: boolean[] = [];
  for (let b = 0; b < grid.boards; b++) {
    locked.push(lockOf(state.cells, grid, asBoardId(b), state.lockWhen, state.owners));
  }
  return locked;
}
