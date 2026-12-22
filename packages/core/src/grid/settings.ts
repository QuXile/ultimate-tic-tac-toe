import type { SettingDef, Settings } from '../types';
import { MAX_SIDE } from './marks';
import { gridKey, type Grid } from './geometry';

export const GRID_SETTINGS: readonly SettingDef[] = [
  {
    key: 'cols',
    label: '棋盘列数',
    type: 'int',
    default: 3,
    min: 2,
    max: MAX_SIDE,
    description: '棋盘和每个宫的列数相同。',
  },
  {
    key: 'rows',
    label: '棋盘行数',
    type: 'int',
    default: 3,
    min: 2,
    max: MAX_SIDE,
    description: '行列数可以不同。',
  },
  {
    key: 'k',
    label: '连子长度',
    type: 'int',
    default: 0,
    min: 0,
    max: MAX_SIDE,
    description: '连成一线需要的棋子数。选择自动时取棋盘短边的长度。',
  },
];

function readInt(values: Settings, key: string, min: number, max: number): number | null {
  const raw = values[key];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

const GRIDS = new Map<number, Grid>();

export function resolveGrid(values: Settings): Grid {
  const cols = readInt(values, 'cols', 2, MAX_SIDE);
  if (cols === null) throw new Error('棋盘列数只能是 2 到 5 之间的整数。');

  const rows = values['rows'] === undefined ? 3 : readInt(values, 'rows', 2, MAX_SIDE);
  if (rows === null) throw new Error('棋盘行数只能是 2 到 5 之间的整数。');

  const rawK = readInt(values, 'k', 0, MAX_SIDE);
  if (rawK === null) throw new Error('连子长度只能是 0 到 5 之间的整数。');
  if (rawK === 1) throw new Error('连子长度至少为 2。选择自动时取短边的长度。');

  const shortSide = Math.min(cols, rows);
  if (rawK > shortSide) {
    throw new Error(`连子长度不能超过短边，当前最多连 ${shortSide} 子。`);
  }
  const k = rawK === 0 ? shortSide : rawK;

  const cacheKey = gridKey(cols, rows, k);
  let grid = GRIDS.get(cacheKey);
  if (grid === undefined) {
    const per = cols * rows;
    grid = { cols, rows, k, boards: per, cells: per };
    GRIDS.set(cacheKey, grid);
  }
  return grid;
}

function describeGrid(grid: Grid): string {
  return `${grid.cols}×${grid.rows} · 连 ${grid.k}`;
}

function describeInvalidSettings(values: Settings): string {
  return `${String(values['cols'] ?? '?')}×${String(values['rows'] ?? '?')} · 设置有问题`;
}

export function describeGridSettings(values: Settings, ...extra: readonly string[]): string {
  try {
    return [describeGrid(resolveGrid(values)), ...extra].join(' · ');
  } catch {
    return describeInvalidSettings(values);
  }
}
