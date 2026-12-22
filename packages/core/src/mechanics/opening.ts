import { moveAt, resolveGrid, type Grid } from '../grid';
import { asBoardId, asCellId, type Move, type Settings, type SettingValue } from '../types';

export const OPENING_PRESETS = [
  { value: '*', label: '不限' },
  { value: 'center', label: '中央宫' },
  { value: 'corner', label: '四角宫' },
  { value: 'edge', label: '最外圈宫' },
  { value: 'centers', label: '每宫中央格' },
  { value: 'corners', label: '每宫四角格' },
  { value: 'corner-centers', label: '角宫中央格' },
  { value: 'center-sides', label: '中央宫边格' },
] as const;

export function customOpening(grid: Grid, masks: readonly number[]): string {
  return `${grid.cols}x${grid.rows}:${masks.join(',')}`;
}

export function openingMasks(grid: Grid, value: SettingValue = '*'): number[] {
  const { cols, rows, cells } = grid;
  const full = (1 << cells) - 1;
  if (typeof value !== 'string') throw Error('请选择第一步可落子的位置。');
  if (value.includes(':')) {
    const [size, body, rest] = value.split(':');
    if (size !== `${cols}x${rows}`) throw Error('第一步限制与棋盘尺寸不符。请重新选格，或恢复原来的行列数。');
    const masks = body!.split(',');
    if (rest !== undefined || masks.length !== cells || masks.some(n => !/^\d+$/.test(n) || Number(n) > full)) {
      throw Error('第一步包含无效位置，请重新选格。');
    }
    return masks.map(Number);
  }

  if (value === '*') return new Array<number>(cells).fill(full);
  let edge = 0, corner = 0, center = 0;
  for (let i = 0; i < cells; i++) {
    const x = i % cols, y = Math.floor(i / cols);
    const outerX = x === 0 || x === cols - 1;
    const outerY = y === 0 || y === rows - 1;
    if (outerX || outerY) edge |= 1 << i;
    if (outerX && outerY) corner |= 1 << i;
    if (Math.abs(2 * x + 1 - cols) <= 1 && Math.abs(2 * y + 1 - rows) <= 1) center |= 1 << i;
  }
  const pick = (boards: number, allowed = full) =>
    Array.from({ length: cells }, (_, b) => boards & (1 << b) ? allowed : 0);
  switch (value) {
    case 'center': return pick(center);
    case 'corner': return pick(corner);
    case 'edge': return pick(edge);
    case 'centers': return pick(full, center);
    case 'corners': return pick(full, corner);
    case 'corner-centers': return pick(corner, center);
    case 'center-sides': return pick(center, (edge ^ corner) || edge);
    default: throw Error('无法识别第一步限制，请重新选择。');
  }
}

export function parseOpening(value: SettingValue, grid: Grid): {
  moves: readonly Move[] | null; error: string | null;
} {
  let masks;
  try { masks = openingMasks(grid, value); }
  catch (error) { return { moves: null, error: (error as Error).message }; }
  if (masks.every(mask => mask === (1 << grid.cells) - 1)) return { moves: null, error: null };
  const moves: Move[] = [];
  for (let b = 0; b < masks.length; b++) {
    for (let c = 0; c < grid.cells; c++) {
      if (masks[b]! & (1 << c)) moves.push(moveAt(asBoardId(b), asCellId(c)));
    }
  }
  return moves.length ? { moves, error: null } : { moves: null, error: '请为第一步至少选择一个格子。' };
}

export function openingLabel(values: Settings, raw: string): string {
  const pattern = OPENING_PRESETS.find(p => p.value === raw);
  if (pattern) return raw === '*' ? '第一步不限' : '第一步限' + pattern.label;
  let grid;
  try { grid = resolveGrid(values); } catch { return '第一步待设置'; }
  const { moves, error } = parseOpening(raw, grid);
  return error ? '第一步待设置' : moves ? `第一步可选 ${moves.length} 格` : '第一步不限';
}
