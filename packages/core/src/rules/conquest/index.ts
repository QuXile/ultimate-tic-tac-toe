import { withAIs, standardMinimaxAi } from '../../ai';
import { MAX_CELLS } from '../../grid';
import type { SettingDef } from '../../types';
import { ownership, type StandardState } from '../standard';

const goal: SettingDef = {
  key: 'target', label: '获胜宫数', type: 'int', default: 0, min: 0, max: MAX_CELLS,
  description: (_, values) => `先赢下指定数量的宫即胜。填 0 时自动取过半数，当前为 ${Math.floor(Number(values['cols']) * Number(values['rows']) / 2) + 1} 宫。`,
  validate: (value, values) => Number(value) > Number(values['cols']) * Number(values['rows'])
    ? '获胜宫数不能超过棋盘上的总宫数。' : null,
};

const settings = [...ownership.settings(), goal];

export const conquestRule = withAIs<StandardState>({
  ...ownership,
  meta: {
    id: 'conquest-uttt', name: '抢宫规则', version: '1.0.0',
    description: '宫内连线赢下该宫。先达到目标宫数者胜，无人达标时比宫数。',
  },
  settings: () => settings,
  defaults: () => ({ ...ownership.defaults(), target: 0 }),
  create(values) {
    const state = ownership.create(values);
    const target = Number(values['target'] ?? 0);
    if (!Number.isInteger(target) || target < 0 || target > state.grid.boards) {
      throw new Error('获胜宫数应为 0 到总宫数之间的整数。');
    }
    return { ...state, target: target || Math.floor(state.grid.boards / 2) + 1 };
  },
  describeSettings(values) {
    const n = Number(values['target'] ?? 0);
    return ownership.describeSettings(values) + (n ? ` · 抢 ${n} 宫` : ' · 抢占过半宫数');
  },
}, standardMinimaxAi);
