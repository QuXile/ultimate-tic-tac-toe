import type { BoardId, CellId, FlatIndex } from '../types';
import { asFlatIndex } from '../types';
import { EMPTY } from './marks';

export interface Grid {
  readonly cols: number;
  readonly rows: number;
  readonly k: number;
  readonly boards: number;
  readonly cells: number;
}

export function gridKey(cols: number, rows: number, k: number): number {
  return (cols << 6) | (rows << 3) | k;
}

function boardRowOf(grid: Grid, board: BoardId): number {
  return Math.floor(board / grid.cols);
}

function boardColOf(grid: Grid, board: BoardId): number {
  return board % grid.cols;
}

export function isBoardFull(cells: ArrayLike<number>, grid: Grid, board: BoardId): boolean {
  const base = board * grid.cells;
  for (let c = 0; c < grid.cells; c++) if (cells[base + c] === EMPTY) return false;
  return true;
}

export function flatWidth(grid: Grid): number {
  return grid.cols * grid.cols;
}

export function flatHeight(grid: Grid): number {
  return grid.rows * grid.rows;
}

export function flatIndex(grid: Grid, board: BoardId, cell: CellId): FlatIndex {
  const row = boardRowOf(grid, board) * grid.rows + Math.floor(cell / grid.cols);
  const col = boardColOf(grid, board) * grid.cols + (cell % grid.cols);
  return asFlatIndex(row * flatWidth(grid) + col);
}
