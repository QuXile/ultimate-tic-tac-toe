import type { BoardId, CellId, Mark, Move, Player } from '../types';
import { asBoardId, asCellId } from '../types';
import type { Grid } from './geometry';

export const EMPTY: Mark = 0;
export const MAX_SIDE = 5;
export const MAX_CELLS = MAX_SIDE ** 2;
export const MAX_MOVES = MAX_CELLS ** 2;

export function cellIndex(grid: Grid, board: BoardId, cell: CellId): number {
  return board * grid.cells + cell;
}

export function inGrid(grid: Grid, board: BoardId, cell: CellId): boolean {
  return (
    Number.isInteger(board) &&
    Number.isInteger(cell) &&
    board >= 0 &&
    board < grid.boards &&
    cell >= 0 &&
    cell < grid.cells
  );
}

export function markOf(player: Player): Mark {
  return (player + 1) as Mark;
}

export function encodeMove(m: Move): string {
  return `${m.board}-${m.cell}`;
}

export function decodeMove(key: string): Move {
  const dash = key.indexOf('-');
  const board = Number(key.slice(0, dash));
  const cell = Number(key.slice(dash + 1));
  if (!Number.isSafeInteger(board) || !Number.isSafeInteger(cell) || board < 0 || cell < 0 || key !== `${board}-${cell}`) {
    throw new Error(`无法识别走法「${key}」`);
  }
  return { board: asBoardId(board), cell: asCellId(cell) };
}

// 搜索树和置换表只存下标，各种尺寸共用走法对象。
export const MOVE_BY_CODE: readonly Move[] = Array.from({ length: MAX_MOVES }, (_, i) => ({
  board: asBoardId(Math.floor(i / MAX_CELLS)), cell: asCellId(i % MAX_CELLS),
}));

export function moveCode(move: Move) {
  return move.board * MAX_CELLS + move.cell;
}

export function moveAt(board: BoardId, cell: CellId): Move {
  return MOVE_BY_CODE[board * MAX_CELLS + cell]!;
}

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

export function ordinalOf(n: number): string {
  return CN[n] ?? String(n + 1);
}

export function describeMove(m: Move): string {
  return `${ordinalOf(m.board)}宫${ordinalOf(m.cell)}格`;
}
