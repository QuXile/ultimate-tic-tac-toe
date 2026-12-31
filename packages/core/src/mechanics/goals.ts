import { MAX_CELLS, MAX_MOVES, MAX_SIDE, type Grid } from '../grid';
import type { SettingDef, Settings } from '../types';

export const OWNERSHIP = {
  first: ['首次连线', '首次连出宫内线的一方获得该宫，之后归属不变。'],
  last: ['最近一次连线', '每次连出新线，该宫就归本次连线的一方。'],
  lead: ['连线数领先', '归宫内连线更多的一方。连线数相同则解除归属。'],
  cancel: ['双方连线后抵消', '首次连线的一方获得该宫。双方都有连线后，永久解除归属。'],
  none: ['不判归属', '双方都不占宫，仍可限制落子和统计连线。'],
} as const;
export type Ownership = keyof typeof OWNERSHIP;

// 顺序对应 native/game.hpp 的 Metric。存档保留可读的名称。
export const METRICS = {
  score: '总分', territory: '归属宫数', local: '宫内线数', cross: '宫间线数',
  fewer: '用子更少', earlier: '先达到相同宫数', macro: '全盘连宫条数',
} as const;
export type Metric = keyof typeof METRICS;
export const METRIC_KEYS = Object.keys(METRICS) as Metric[];
export const FALLBACK = { draw: '和棋', first: '先手胜', second: '后手胜' } as const;

export const WEIGHTS = [
  { key: 'localWeight', metric: 'local', label: '每条宫内线' },
  { key: 'crossWeight', metric: 'cross', label: '每条宫间线' },
  { key: 'boardWeight', metric: 'territory', label: '每个归属宫' },
  { key: 'macroWeight', metric: 'macro', label: '每条全盘连宫' },
] as const;
export const GOALS = { goalScore: 'score', target: 'territory', goalLocal: 'local', goalCross: 'cross' } as const;

export function ownershipBan(value: unknown) {
  return value === 'owned' || value === 'rivalOwned';
}

function number(key: string, label: string, max: number, min = 0): SettingDef {
  return { key, label, type: 'int', default: 0, min, max };
}

const MAX_WEIGHT = 999;
const MAX_SCORE = (8 * MAX_MOVES + 5 * MAX_CELLS) * MAX_WEIGHT;

export const GOAL_SETTINGS: readonly SettingDef[] = [
  {
    key: 'ownership', type: 'select', default: 'first', label: '归属判定',
    options: Object.entries(OWNERSHIP).map(([value, [label]]) => ({ value, label })),
    description: (value, s) => {
      const fixed = s['banX'] === 'line' && s['banO'] === 'line';
      return OWNERSHIP[value as Ownership][1] + (fixed && value !== 'first' && value !== 'none'
        ? '当前首次连线后双方均不得落子，归属不会再改变。' : '');
    },
  },
  number('macroK', '全盘连宫长度', MAX_SIDE),
  number('crossK', '宫间连子长度', MAX_SIDE),
  ...WEIGHTS.map(({ key, label }) => number(key, label, MAX_WEIGHT)),
  { key: 'winMacro', type: 'bool', label: '全盘连宫即胜', default: true },
  number('target', METRICS[GOALS.target], MAX_CELLS, -1),
  number('goalScore', METRICS[GOALS.goalScore], MAX_SCORE),
  number('goalLocal', METRICS[GOALS.goalLocal], MAX_MOVES * 4),
  number('goalCross', METRICS[GOALS.goalCross], MAX_MOVES * 4),
  number('limit', '总手数上限', MAX_MOVES),
  { key: 'allOwned', type: 'bool', label: '所有宫均有归属时结算', default: false },
  { key: 'ranking', type: 'text', label: '终局比较顺序', default: '' },
  { key: 'fallback', type: 'select', label: '仍未分出胜负时', default: 'draw',
    options: Object.entries(FALLBACK).map(([value, label]) => ({ value, label })) },
];

export function readRanking(value: unknown): Metric[] {
  return value ? String(value).split(',') as Metric[] : [];
}

export function goalsOf(s: Settings, grid: Grid) {
  const num = (key: string) => Number(s[key] ?? 0);
  const ownership = (s['ownership'] ?? 'first') as Ownership;
  const ranking = readRanking(s['ranking']);
  const winMacro = s['winMacro'] !== false;
  const target = num('target') === -1 ? Math.floor(grid.boards / 2) + 1 : num('target');
  const goalScore = num('goalScore'), goalLocal = num('goalLocal'), goalCross = num('goalCross');
  const localWeight = num('localWeight'), crossWeight = num('crossWeight');
  const boardWeight = num('boardWeight'), macroWeight = num('macroWeight');
  const limit = num('limit'), allOwned = !!s['allOwned'];
  const fallback = (s['fallback'] ?? 'draw') as keyof typeof FALLBACK;
  const macro = num('macroK') || grid.k, cross = num('crossK') || grid.k;
  const short = Math.min(grid.cols, grid.rows);
  if (macro < 2 || macro > short) throw Error('全盘连宫长度须在 2 和棋盘短边之间。');
  if (cross < 2 || cross > Math.min(MAX_SIDE, short ** 2)) throw Error('宫间连子长度超出可选范围。');
  const macroK = winMacro || macroWeight || ranking.includes('macro') ? macro : grid.k;
  const crossK = crossWeight || goalCross || ranking.includes('cross') ? cross : 0;
  if (target > grid.boards) throw Error('获胜宫数不能超过总宫数。');
  if (limit > grid.boards * grid.cells) throw Error('总手数上限不能超过棋盘格数。');
  if (ranking.some(v => !Object.hasOwn(METRICS, v)) || new Set(ranking).size !== ranking.length)
    throw Error('终局比较项目无效或重复。');
  if (ranking.includes('earlier') && (ownership !== 'first' || !ranking.includes('territory') ||
      ranking.indexOf('earlier') !== ranking.indexOf('territory') + 1))
    throw Error('按先后决胜需要固定首次归属，并紧跟在归属宫数之后。');
  if (ownership === 'none') {
    if (winMacro || target || allOwned || boardWeight || macroWeight || ranking.includes('territory') || ranking.includes('macro'))
      throw Error('要比较归属宫或全盘连宫，请先启用归属判定。');
    if ([s['banX'], s['banO']].some(ownershipBan))
      throw Error('按归属限制落子需要先启用归属判定。');
  }
  if ((goalScore || ranking.includes('score')) && !localWeight && !crossWeight && !boardWeight && !macroWeight)
    throw Error('要使用总分，请先为至少一项设置分值。');
  if (!winMacro && !target && !goalScore && !goalLocal && !goalCross && !ranking.length)
    throw Error('请启用至少一项即时获胜条件或终局比较项目。');
  return { ownership, winMacro, macroK, crossK, target, goalScore, goalLocal, goalCross,
    localWeight, crossWeight, boardWeight, macroWeight, limit, allOwned, ranking, fallback };
}

export type Goals = ReturnType<typeof goalsOf>;

export function victoryLabels(g: Goals) {
  const items: string[] = [];
  if (g.winMacro) items.push('全盘连 ' + g.macroK + ' 宫');
  if (g.target) items.push('拥有 ' + g.target + ' 宫');
  if (g.goalScore) items.push('总分达 ' + g.goalScore + ' 分');
  if (g.goalLocal) items.push('宫内线达 ' + g.goalLocal + ' 条');
  if (g.goalCross) items.push('宫间线达 ' + g.goalCross + ' 条');
  return items;
}

export function scoring(s: Settings | Goals) {
  const parts = WEIGHTS.filter(({ key }) => Number(s[key]) > 0);
  const formula = parts.map(({ key, metric }) => METRICS[metric] + (s[key] === 1 ? '' : ' × ' + s[key])).join(' + ');
  return { parts, formula: formula ? '总分 = ' + formula : '' };
}

export function goalsSummary(g: Goals) {
  const items = victoryLabels(g);
  const { formula } = scoring(g);
  return [
    g.ownership === 'none' ? '不判归属' : '归属按' + OWNERSHIP[g.ownership][0] + '判定',
    ...(g.crossK ? ['宫间连 ' + g.crossK + ' 子'] : []),
    ...(!g.winMacro && (g.macroWeight || g.ranking.includes('macro')) ? ['全盘连 ' + g.macroK + ' 宫'] : []),
    ...(formula ? [formula] : []),
    ...(items.length ? [items.join('或') + '即胜'] : []),
    ...(g.limit ? ['下满 ' + g.limit + ' 手结算'] : []),
    ...(g.allOwned ? ['所有宫均有归属时结算'] : []),
    ...(g.ranking.length ? ['终局依次比' + g.ranking.map(key => METRICS[key]).join('、')] : []),
    '未分胜负则' + FALLBACK[g.fallback],
  ];
}
