import {
  asBoardId, asCellId, cellIndex, linesOf,
  type Grid, type Player, type ViewModel,
} from '@uttt/core';
import type { CellView } from '../decide';

export const STEP_MIN_CELL_PX = 26;

export function gridPaths(width: number, height: number, cols = width, rows = height) {
  let fine = '', bold = '';
  for (let x = 1; x < width; x++) {
    const path = `M${x} 0v${height}`;
    if (x % cols) fine += path; else bold += path;
  }
  for (let y = 1; y < height; y++) {
    const path = `M0 ${y}h${width}`;
    if (y % rows) fine += path; else bold += path;
  }
  return { fine, bold };
}

export function dotPath(mask: number, cols: number) {
  let path = '';
  for (let i = 0; mask; mask >>>= 1, i++) {
    if (mask & 1) path += `M${i % cols + .5} ${Math.floor(i / cols) + .5}h.001`;
  }
  return path;
}

export function boardMetrics(boxW: number, boxH: number, cols: number, rows: number) {
  const side = Math.min(boxW, boxH);
  const outer = Math.min(6, Math.max(3, Math.round(side / (48 * Math.max(cols, rows)))));
  const inner = 1;

  function limit(size: number, count: number): number {
    return (size - (count + 1) * outer - count * (count - 1) * inner) / (count * count);
  }

  const cellPx = Math.max(0, Math.min(limit(boxW, cols), limit(boxH, rows)));
  const boardW = cols * cellPx + (cols - 1) * inner;
  const boardH = rows * cellPx + (rows - 1) * inner;
  const macroW = cols * boardW + (cols + 1) * outer;
  const macroH = rows * boardH + (rows + 1) * outer;

  function origin(board: number) {
    return {
      x: outer + (board % cols) * (boardW + outer),
      y: outer + Math.floor(board / cols) * (boardH + outer),
    };
  }

  function topLeft(board: number, cell: number) {
    const { x, y } = origin(board);
    return {
      x: x + (cell % cols) * (cellPx + inner),
      y: y + Math.floor(cell / cols) * (cellPx + inner),
    };
  }

  return { outer, inner, cellPx, boardW, boardH, macroW, macroH, origin, topLeft };
}

type Metrics = ReturnType<typeof boardMetrics>;

interface Stroke {
  key: string;
  points: string;
  player: Player;
}

export function winningPaths(view: ViewModel, grid: Grid, metrics: Metrics): Stroke[] {
  const out: Stroke[] = [];
  if (view.selectable.length || !metrics.cellPx || !view.boardOwners.some(owner => owner !== null)) return out;
  for (const line of linesOf(grid)) {
    const player = view.boardOwners[line[0]!];
    if (player == null || !line.every(board => view.boardOwners[board] === player)) continue;
    const points = line.map(board => {
      const { x, y } = metrics.origin(board);
      return point(x + metrics.boardW / 2, y + metrics.boardH / 2);
    });
    out.push({ key: line.join('-'), player, points: points.join(' ') });
  }
  return out;
}

function point(x: number, y: number): string {
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}

export function scorePaths(view: ViewModel, grid: Grid, metrics: Metrics, k = grid.k): Stroke[] {
  if (!metrics.cellPx || (!view.lines?.length && !view.flatLines?.length)) return [];
  const { cols, rows } = grid;

  function center(board: number, cell: number): string {
    const { x, y } = metrics.topLeft(board, cell);
    return point(x + metrics.cellPx / 2, y + metrics.cellPx / 2);
  }

  const out: Stroke[] = [];
  for (const { board, from, to, player } of view.lines ?? []) {
    out.push({ key: `${board}-${from}-${to}`, player, points: center(board, from) + ' ' + center(board, to) });
  }
  for (const { from, to, player } of view.flatLines ?? []) {
    const delta = (to - from) / (k - 1);
    const points: string[] = [];
    for (let i = 0; i < k; i++) {
      const flat = from + delta * i;
      const row = Math.floor(flat / (cols * cols));
      const col = flat % (cols * cols);
      const board = Math.floor(row / rows) * cols + Math.floor(col / cols);
      points.push(center(board, (row % rows) * cols + col % cols));
    }
    out.push({ key: `${from}-${to}`, player, points: points.join(' ') });
  }
  return out;
}

export function entryCell(cells: readonly CellView[], grid: Grid): number {
  return cells.find(cell => cell.legal)?.index ??
    cellIndex(grid, asBoardId(Math.floor(grid.boards / 2)), asCellId(Math.floor(grid.cells / 2)));
}

const arrows: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
};

export function gridFocus(index: number, grid: Grid, key: string): number | undefined {
  const delta = arrows[key];
  if (!delta) return undefined;
  const row = Math.min(grid.rows - 1, Math.max(0, Math.floor(index / grid.cols) + delta[0]));
  const col = Math.min(grid.cols - 1, Math.max(0, index % grid.cols + delta[1]));
  return row * grid.cols + col;
}

export function nextFocus(cell: CellView, grid: Grid, key: string, across: boolean): number | undefined {
  const next = gridFocus(across ? cell.board : cell.cell, grid, key);
  if (next === undefined) return;
  return cellIndex(grid, asBoardId(across ? next : cell.board), asCellId(across ? cell.cell : next));
}
