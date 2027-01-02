import { MAX_MOVES } from '../../grid';
import type { SettingDef, Settings } from '../../types';
import { noteInfoSetting } from '../searchInfo';
import { type BudgetSpec, NORMAL, STRONGEST, TEMPERATURE, readBudget, searchBudget, searchSettings } from '../util';

const DEPTH_LIMIT: BudgetSpec = { key: 'depth', default: NORMAL.depth, min: 1, max: MAX_MOVES };
const nodes = { key: 'nodeLimit', default: NORMAL.nodeLimit, min: 0, max: STRONGEST.nodeLimit };

const minimaxLimits: SettingDef[] = [
  { ...DEPTH_LIMIT, label: '搜索深度', type: 'int',
    description: '每手一层，最多搜到剩余空格数。' },
  { ...nodes, label: '节点上限', type: 'int',
    description: value => value === 0 ? '不限节点。若也不限时，深搜可能耗时很长。'
      : '达到上限时沿用上次完整结果。0 表示不限。' },
];

export const MINIMAX_SETTINGS: readonly SettingDef[] = [
  ...searchSettings('搜索量', ...minimaxLimits),
  {
    ...TEMPERATURE,
    description: '0 选最高分，越大越随机。',
  },
  noteInfoSetting('每一步都记录搜索深度、节点数和用时。'),
];

export function resolveMinimaxBudget(settings: Settings) {
  const { amount, timeLimitMs } = searchBudget(settings, DEPTH_LIMIT);
  return { maxDepth: amount, timeLimitMs, nodeLimit: settings['budget'] === 'time' ? 0 : readBudget(settings, nodes) };
}

export interface MinimaxConfig {
  readonly maxDepth: number;
  readonly cache?: object;
  readonly nodeLimit?: number;
  readonly timeLimitMs: number;
  readonly temperature: number;
}
