import type { BoardId, CellId, FlatLine, GridLine, Mark, Player } from '../types';
import { asBoardId, asCellId, asFlatIndex } from '../types';
import type { Grid } from './geometry';
import { gridKey, flatHeight, flatIndex, flatWidth } from './geometry';
import { cellIndex, markOf } from './marks';

type Line = readonly number[];

/** 四个朝向：横、竖、对角 ↘、对角 ↙（只取四向以免正反产生重复线）。 */
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

/** 生成 `cols×rows` 中所有长度为 `k` 的直线，顺序确定（起点行、起点列、方向）因此同一份输入总是给出同一条顺序。 */
function generateLines(cols: number, rows: number, k: number): Line[] {
  const lines: Line[] = [];
  if (!Number.isInteger(k) || k < 2) return lines;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (const [dr, dc] of DIRECTIONS) {
        const endR = r + (k - 1) * dr;
        const endC = c + (k - 1) * dc;
        if (endR < 0 || endR >= rows || endC < 0 || endC >= cols) continue;
        const line: number[] = [];
        for (let i = 0; i < k; i++) line.push((r + i * dr) * cols + (c + i * dc));
        lines.push(line);
      }
    }
  }
  return lines;
}

interface Tables {
  board?: Line[];
  flat?: Line[];
  through?: Line[][];
  flatMap?: Int32Array;
  boardCursor?: LineCursorTable;
  flatCursor?: LineCursorTable;
  boardPeers?: LineCursorTable;
  flatPeers?: LineCursorTable;
}

interface LineCursorTable {
  readonly starts: Int32Array;
  readonly slots: Int32Array;
}

/** 把线表拍成游标形式；`index` 负责把线里的格号翻成 `slots` 里要放的值。 */
function cursorTableOf(lines: readonly Line[], index: (at: number) => number): LineCursorTable {
  let total = 0;
  for (const line of lines) total += line.length;

  const starts = new Int32Array(lines.length + 1);
  const slots = new Int32Array(total);
  let at = 0;
  for (let li = 0; li < lines.length; li++) {
    starts[li] = at;
    const line = lines[li]!;
    for (let i = 0; i < line.length; i++) slots[at++] = index(line[i]!);
  }
  starts[lines.length] = at;
  return { starts, slots };
}

const tables: Tables[] = [];

function tablesOf(grid: Grid): Tables {
  return tables[gridKey(grid.cols, grid.rows, grid.k)] ??= {};
}

export function linesOf(grid: Grid): Line[] {
  return tablesOf(grid).board ??= generateLines(grid.cols, grid.rows, grid.k);
}

export function macroLinesThrough(grid: Grid): readonly (readonly Line[])[] {
  const tables = tablesOf(grid);
  if (tables.through) return tables.through;
  const through: Line[][] = [];
  for (const line of linesOf(grid)) for (const at of line) (through[at] ??= []).push(line);
  return tables.through = through;
}

function flatLinesOf(grid: Grid): Line[] {
  return tablesOf(grid).flat ??= generateLines(flatWidth(grid), flatHeight(grid), grid.k);
}

export function boardLineCursor(grid: Grid): LineCursorTable {
  const tables = tablesOf(grid);
  return (tables.boardCursor ??= cursorTableOf(linesOf(grid), (at) => at));
}

export function flatLineTable(grid: Grid): LineCursorTable {
  const tables = tablesOf(grid);
  if (!tables.flatCursor) {
    const map = flatCellIndexes(grid);
    tables.flatCursor = cursorTableOf(flatLinesOf(grid), (at) => map[at]!);
  }
  return tables.flatCursor;
}

export function flatCellIndexes(grid: Grid): Int32Array {
  const tables = tablesOf(grid);
  if (!tables.flatMap) {
    const map = new Int32Array(flatWidth(grid) * flatHeight(grid));
    for (let b = 0; b < grid.boards; b++) {
      const board = asBoardId(b);
      for (let c = 0; c < grid.cells; c++) {
        const cell = asCellId(c);
        map[flatIndex(grid, board, cell)] = cellIndex(grid, board, cell);
      }
    }
    tables.flatMap = map;
  }
  return tables.flatMap;
}

/** 这一条线在 `base` 宫上是不是该玩家的整条连子。 */
function lineOwned(cells: ArrayLike<number>, base: number, line: Line, want: Mark): boolean {
  for (const c of line) if (cells[base + c] !== want) return false;
  return true;
}

/**
 * 以落点为下标，按每条线剩下的 k−1 格分组。跨宫表一次性转换成 cells 下标。
 * 可以直接对未落子的局面判线，排序和模拟都不需要为了试走复制盘面。
 */
export function linePeers(grid: Grid, cross: boolean): LineCursorTable {
  const tables = tablesOf(grid);
  const known = cross ? tables.flatPeers : tables.boardPeers;
  if (known) return known;
  const lines = cross ? flatLineTable(grid) : boardLineCursor(grid);
  const peers: number[][] = Array.from({ length: cross ? grid.cells * grid.boards : grid.cells }, () => []);
  for (let at = 0; at < lines.slots.length; at += grid.k) {
    for (let i = at; i < at + grid.k; i++) {
      const row = peers[lines.slots[i]!]!;
      for (let j = at; j < at + grid.k; j++) if (i !== j) row.push(lines.slots[j]!);
    }
  }
  const table = cursorTableOf(peers, i => i);
  if (cross) tables.flatPeers = table;
  else tables.boardPeers = table;
  return table;
}

/** 假定落点属于 player，只检查同线的其他格。 */
export function hasLineThrough(
  cells: ArrayLike<number>,
  grid: Grid,
  board: BoardId,
  cell: CellId,
  player: Player,
  cross = false,
): boolean {
  return completions(cells, grid, board, cell, player, cross, true) > 0;
}

export function completedLines(
  cells: ArrayLike<number>,
  grid: Grid,
  board: BoardId,
): GridLine[] {
  const base = board * grid.cells;
  const out: GridLine[] = [];
  for (const line of linesOf(grid)) {
    const from = line[0]!;
    const mark = cells[base + from] as Mark;
    if (!mark || !lineOwned(cells, base, line, mark)) continue;
    out.push({ board, from: asCellId(from), to: asCellId(line[line.length - 1]!), player: mark === 1 ? 0 : 1 });
  }
  return out;
}

/** 跨宫画线使用整盘坐标。 */
export function completedFlatLines(cells: ArrayLike<number>, grid: Grid): FlatLine[] {
  const map = flatCellIndexes(grid);
  const out: FlatLine[] = [];
  for (const line of flatLinesOf(grid)) {
    const want = cells[map[line[0]!]!];
    if (!want) continue;
    let owned = true;
    for (const at of line) {
      if (cells[map[at]!] !== want) {
        owned = false;
        break;
      }
    }
    if (!owned) continue;
    const from = line[0]!;
    out.push({ from: asFlatIndex(from), to: asFlatIndex(line[line.length - 1]!), player: want === 1 ? 0 : 1 });
  }
  return out;
}

export function countOwnedThrough(
  cells: ArrayLike<number>,
  grid: Grid,
  board: BoardId,
  cell: CellId,
  player: Player,
  cross: boolean,
): number {
  if (cells[cellIndex(grid, board, cell)] !== markOf(player)) return 0;
  return completions(cells, grid, board, cell, player, cross, false);
}

function completions(
  cells: ArrayLike<number>, grid: Grid, board: BoardId, cell: CellId,
  player: Player, cross: boolean, firstOnly: boolean,
): number {
  const want = markOf(player);
  const index = cellIndex(grid, board, cell);
  const base = cross ? 0 : board * grid.cells;
  const at = cross ? index : cell;
  const { starts, slots } = linePeers(grid, cross);
  const step = grid.k - 1;
  let n = 0;
  outer: for (let i = starts[at]!; i < starts[at + 1]!; i += step) {
    for (let j = i; j < i + step; j++) if (cells[base + slots[j]!] !== want) continue outer;
    if (firstOnly) return 1;
    n++;
  }
  return n;
}
