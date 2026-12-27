import { moveAt, resolveGrid, type Grid } from '../grid';
import { asBoardId, asCellId, type Move, type Settings } from '../types';

export const ANY_OPENING = { firstBoards: '*', firstCells: '*' } as const;

export const OPENING_PATTERNS = [
  { value: '*', label: '任意' },
  { value: 'center', label: '中央' },
  { value: 'corner', label: '四角' },
  { value: 'side', label: '边' },
  { value: 'edge', label: '外圈' },
] as const;

type Pattern = typeof OPENING_PATTERNS[number]['value'];

function areas({ cols, rows, cells }: Grid): Record<Pattern, number> {
  let edge = 0, corner = 0, center = 0;
  for (let i = 0; i < cells; i++) {
    const x = i % cols, y = Math.floor(i / cols);
    const outerX = x === 0 || x === cols - 1;
    const outerY = y === 0 || y === rows - 1;
    if (outerX || outerY) edge |= 1 << i;
    if (outerX && outerY) corner |= 1 << i;
    if (Math.abs(2 * x + 1 - cols) <= 1 && Math.abs(2 * y + 1 - rows) <= 1) center |= 1 << i;
  }
  return { '*': (1 << cells) - 1, center, corner, side: (edge ^ corner) || edge, edge };
}

export function customOpening(grid: Grid, masks: readonly number[]) {
  return { firstBoards: '*', firstCells: `${grid.cols}x${grid.rows}:${masks.join(',')}` };
}

// 棋盘和单宫同形。组合只需两个掩码，逐宫编辑另存每宫的掩码。
export function openingMasks(grid: Grid, values: Settings): number[] {
  const { firstBoards = '*', firstCells = '*' } = values;
  if (typeof firstCells !== 'string' || typeof firstBoards !== 'string') throw Error('请选择首步可落子的宫和格。');
  const area = areas(grid);
  if (firstCells.includes(':')) {
    if (firstBoards !== '*') throw Error('逐宫选格时不能再限定宫。');
    const [size, body, rest] = firstCells.split(':');
    if (size !== `${grid.cols}x${grid.rows}`) throw Error('首步限制与棋盘尺寸不符。请重新选格，或恢复原来的行列数。');
    const masks = body!.split(',');
    if (rest !== undefined || masks.length !== grid.boards || masks.some(n => !/^\d+$/.test(n) || Number(n) > area['*'])) {
      throw Error('首步包含无效位置，请重新选格。');
    }
    return masks.map(Number);
  }
  if (!Object.hasOwn(area, firstBoards) || !Object.hasOwn(area, firstCells)) throw Error('无法识别首步限制，请重新选择。');
  const boards = area[firstBoards as Pattern], cells = area[firstCells as Pattern];
  return Array.from({ length: grid.boards }, (_, b) => boards & (1 << b) ? cells : 0);
}

export function parseOpening(values: Settings, grid: Grid): {
  moves: readonly Move[] | null; error: string | null;
} {
  let masks;
  try { masks = openingMasks(grid, values); }
  catch (error) { return { moves: null, error: (error as Error).message }; }
  if (masks.every(mask => mask === (1 << grid.cells) - 1)) return { moves: null, error: null };
  const moves: Move[] = [];
  for (let b = 0; b < masks.length; b++) {
    for (let c = 0; c < grid.cells; c++) {
      if (masks[b]! & (1 << c)) moves.push(moveAt(asBoardId(b), asCellId(c)));
    }
  }
  return moves.length ? { moves, error: null } : { moves: null, error: '首步至少要有一个可选格。' };
}

export function openingLabel(values: Settings): string {
  const board = OPENING_PATTERNS.find(p => p.value === values['firstBoards']);
  const cell = OPENING_PATTERNS.find(p => p.value === values['firstCells']);
  if (board && cell) {
    if (board.value === '*' && cell.value === '*') return '首步不限';
    return `首步限${board.label}宫的${cell.label}格`;
  }
  let grid;
  try { grid = resolveGrid(values); } catch { return '首步待设置'; }
  const { moves, error } = parseOpening(values, grid);
  return error ? '首步待设置' : moves ? `首步可选 ${moves.length} 格` : '首步不限';
}
