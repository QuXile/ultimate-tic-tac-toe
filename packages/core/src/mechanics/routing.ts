import { resolveGrid, type Grid } from '../grid';
import { asBoardId, type BoardId, type SettingDef, type SettingValue } from '../types';

export const ROUTE_PRESETS = [
  { value: 'same', label: '同号指引' },
  { value: 'opposite', label: '中心对称' },
  { value: 'flipX', label: '左右翻转' },
  { value: 'flipY', label: '上下翻转' },
  { value: 'clockwise', label: '顺时针转 90°' },
  { value: 'counterclockwise', label: '逆时针转 90°' },
] as const;

export function routingName(value: SettingValue = 'same'): string {
  return ROUTE_PRESETS.find(p => p.value === value)?.label ?? '自定义映射';
}

// 持久化用一基宫号，局面里只保留按格号索引的零基数组。
export function customRouting(grid: Grid, targets: readonly number[] | string): string {
  const ids = typeof targets === 'string'
    ? targets.trim().split(/[\s,，、·]+/)
    : targets.map(n => String(n + 1));
  const value = `${grid.cols}x${grid.rows}:${ids.join(',')}`;
  routingOf(grid, value);
  return value;
}

export function routingOf(grid: Grid, value: SettingValue = 'same'): readonly BoardId[] {
  const { cols, rows, cells } = grid;
  if (typeof value !== 'string') throw Error('请选择一种落子映射。');
  if (value.includes(':')) {
    const [size, body, rest] = value.split(':');
    if (size !== `${cols}x${rows}`) throw Error('落子映射与棋盘尺寸不符。请重新设置映射，或恢复原来的行列数。');
    const ids = body!.split(',');
    if (rest !== undefined || ids.length !== cells || ids.some(n => !/^[1-9]\d*$/.test(n) || Number(n) > cells)) {
      throw Error(`请为每一格指定目标宫，宫号为 1 至 ${cells}。`);
    }
    return ids.map(n => asBoardId(Number(n) - 1));
  }
  if (cols !== rows && (value === 'clockwise' || value === 'counterclockwise')) {
    throw Error('旋转 90° 需要正方形棋盘。请换一种映射或调整行列数。');
  }
  return Array.from({ length: cells }, (_, cell) => {
    const x = cell % cols;
    const y = Math.floor(cell / cols);
    switch (value) {
      case 'same': return asBoardId(cell);
      case 'opposite': return asBoardId(cells - cell - 1);
      case 'flipX': return asBoardId(y * cols + cols - 1 - x);
      case 'flipY': return asBoardId((rows - 1 - y) * cols + x);
      case 'clockwise': return asBoardId(x * cols + cols - 1 - y);
      case 'counterclockwise': return asBoardId((cols - 1 - x) * cols + y);
      default: throw Error('无法识别落子映射。请重新选择。');
    }
  });
}

export const ROUTING_SETTING: SettingDef = {
  key: 'routing', label: '落子映射', type: 'text', default: 'same',
  description: '你落下的格子决定对方下一步要去的宫。',
  validate(value, values) {
    let grid;
    try { grid = resolveGrid(values); } catch { return null; }
    try { routingOf(grid, value); return null; }
    catch (error) { return (error as Error).message; }
  },
};
