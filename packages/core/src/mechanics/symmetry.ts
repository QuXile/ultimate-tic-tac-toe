import { EMPTY } from '../grid';
import type { Grid } from '../grid';
import type { Move } from '../types';

type Sym = (r: number, c: number) => number;

const SYMMETRIES = new Map<number, readonly Sym[]>();

function symmetriesOf(grid: Grid): readonly Sym[] {
  const key = grid.cols * 100 + grid.rows;
  const cached = SYMMETRIES.get(key);
  if (cached !== undefined) return cached;

  const { cols, rows } = grid;
  const table: Sym[] = [
    (r, c) => r * cols + c, // 0 恒等
    (r, c) => (rows - 1 - r) * cols + c, // 1 上下翻
    (r, c) => r * cols + (cols - 1 - c), // 2 左右翻
    (r, c) => (rows - 1 - r) * cols + (cols - 1 - c), // 3 转 180
  ];
  if (cols === rows) {
    table.push(
      (r, c) => c * cols + r, // 4 主对角
      (r, c) => (rows - 1 - c) * cols + (cols - 1 - r), // 5 副对角
      (r, c) => c * cols + (rows - 1 - r), // 6 顺 90
      (r, c) => (cols - 1 - c) * cols + r, // 7 逆 90
    );
  }
  SYMMETRIES.set(key, table);
  return table;
}

function mapFlat(sym: Sym, grid: Grid, flat: number): number {
  const board = Math.floor(flat / grid.cells);
  const cell = flat % grid.cells;
  const mappedBoard = sym(Math.floor(board / grid.cols), board % grid.cols);
  const mappedCell = sym(Math.floor(cell / grid.cols), cell % grid.cols);
  return mappedBoard * grid.cells + mappedCell;
}

export function symmetricPositions(grid: Grid, board: number, cell: number): number[] {
  const flat = board * grid.cells + cell;
  return symmetriesOf(grid).map(sym => mapFlat(sym, grid, flat));
}

function mapBoard(sym: Sym, grid: Grid, board: number): number {
  return sym(Math.floor(board / grid.cols), board % grid.cols);
}

interface SymmetrySubject {
  readonly routes?: readonly number[];
  readonly cells: ArrayLike<number>;
  readonly owners?: ArrayLike<number | null>;
  readonly nextBoard: number | null;
}

function occupiedOf(state: SymmetrySubject): number {
  const counts = (state as { readonly moveCounts?: readonly number[] }).moveCounts;
  if (counts === undefined) return 0;
  return (counts[0] ?? 0) + (counts[1] ?? 0);
}

export function symmetryMask(grid: Grid, state: SymmetrySubject, occupiedIn?: number): number {
  const table = symmetriesOf(grid);
  const cells = state.cells;
  const next = state.nextBoard;
  const total = grid.boards * grid.cells;

  const occupied = occupiedIn ?? occupiedOf(state);

  let mask = 1; // bit 0 = 恒等：任何局面都成立
  for (let i = 1; i < table.length; i++) {
    const sym = table[i]!;

    if (next !== null && mapBoard(sym, grid, next) !== next) continue;

    // 变换格子再查目标，必须等于先查目标再变换宫位。
    const routes = state.routes;
    if (routes && routes.some((to, from) => mapBoard(sym, grid, to) !== routes[mapBoard(sym, grid, from)])) continue;
    let left = occupied;
    let ok = true;
    for (let f = 0; f < total; f++) {
      if (cells[f] === EMPTY) continue;
      if (cells[mapFlat(sym, grid, f)] !== cells[f]) {
        ok = false;
        break;
      }
      if (--left === 0) break;
    }
    // 不封锁的宫可能双方都连线，此时格子相同也无法推断谁先赢下该宫。
    if (ok && state.owners) {
      for (let b = 0; b < grid.boards; b++) {
        if (state.owners[b] !== state.owners[mapBoard(sym, grid, b)]) { ok = false; break; }
      }
    }
    if (ok) mask |= 1 << i;
  }
  return mask;
}

function orbitRepresentative(
  grid: Grid,
  table: readonly Sym[],
  mask: number,
  move: Move,
): number {
  const flat = move.board * grid.cells + move.cell;
  let rep = flat; // 恒等也一定成立
  for (let i = 1; i < table.length; i++) {
    if ((mask & (1 << i)) === 0) continue;
    const image = mapFlat(table[i]!, grid, flat);
    if (image < rep) rep = image;
  }
  return rep;
}

export function quotientMoves(grid: Grid, legal: readonly Move[], mask: number): Move[] {
  if (mask === 1) return legal as Move[];

  const table = symmetriesOf(grid);
  const seen = new Set<number>();
  const out: Move[] = [];

  for (const move of legal) {
    const rep = orbitRepresentative(grid, table, mask, move);
    if (seen.has(rep)) continue; // 这条轨道已经留过一手了
    seen.add(rep);
    out.push(move);
  }
  return out;
}

export function quotientGroups(
  grid: Grid,
  legal: readonly Move[],
  mask: number,
): Move[][] {
  if (mask === 1) return legal.map((move) => [move]);

  const table = symmetriesOf(grid);
  const groups = new Map<number, Move[]>();

  for (const move of legal) {
    const rep = orbitRepresentative(grid, table, mask, move);
    const group = groups.get(rep);
    if (group === undefined) groups.set(rep, [move]);
    else group.push(move);
  }
  return [...groups.values()];
}
