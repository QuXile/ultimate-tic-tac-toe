import { MAX_MOVES } from '../../grid';
import type { SettingDef, Settings } from '../../types';
import type { TranspositionTable } from './tt';
import { noteInfoSetting } from '../searchInfo';
import { type BudgetSpec, TEMPERATURE, searchBudget, searchSettings } from '../util';

const DEPTH_LIMIT: BudgetSpec = { key: 'depth', default: 6, min: 1, max: MAX_MOVES };

export const MINIMAX_SETTINGS: readonly SettingDef[] = [
  ...searchSettings(DEPTH_LIMIT, '搜索深度', '深度', (_, s) => s['budget'] === 'work'
    ? '固定深度不限制用时，层数越多可能越慢。实际深度最多为剩余空格数。'
    : '逐层搜索，到达时限后采用最近一次完整搜索的结果。'),
  {
    ...TEMPERATURE,
    description: '数值越大越随机，0 时选择本次搜索中评分最高的落子。',
  },
  noteInfoSetting('每一步都记录搜索深度、节点数和用时。'),
];

export function resolveMinimaxBudget(settings: Settings): { maxDepth: number; timeLimitMs: number } {
  const { amount, timeLimitMs } = searchBudget(settings, DEPTH_LIMIT);
  return { maxDepth: amount, timeLimitMs };
}

export interface MinimaxConfig {
  readonly maxDepth: number;
  readonly timeLimitMs: number;
  readonly temperature: number;
  readonly tt?: TranspositionTable;
}
