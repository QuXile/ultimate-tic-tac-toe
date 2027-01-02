import type { AIFactory, Rule } from '../../rule';
import { randomRng } from '../../rng';
import type { SettingDef, Settings } from '../../types';
import { noteInfoSetting, readNoteInfo } from '../searchInfo';
import { NORMAL, STRONGEST, TEMPERATURE, modelExploration, readNumber, requireCurrent, searchBudget, searchSettings } from '../util';
import { neuralSearch } from './search';

export const visits = { key: 'visits', default: NORMAL.visits, min: 2, max: STRONGEST.visits };
export const exploration = {
  key: 'exploration', label: '探索强度', type: 'float', default: modelExploration(), min: 0.1, max: 10,
  description: '值越大，越常尝试访问较少的走法。',
} as const;
const MODEL_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const modes: SettingDef[] = [
  {
    key: 'model', label: '模型', type: 'text', default: 'auto',
    validate: id => MODEL_ID.test(String(id)) ? null : '请选择可用的模型。',
  },
  {
    key: 'mode', label: '决策方式', type: 'select', default: 'puct',
    options: [{ value: 'puct', label: '引导搜索' }, { value: 'policy', label: '直接选点' }],
    description: mode => mode === 'policy' ? '双头模型直接选点。'
      : '模型引导搜索。首次加载另计，最后一次分析可能略超时。',
  },
];

const tuning: SettingDef[] = [
  { ...exploration, visibleWhen: s => s['mode'] !== 'policy' },
  { ...TEMPERATURE, description: '0 选排名最高的走法，越大越随机。' },
  noteInfoSetting('在每步备注中记录模型、分析次数和用时。'),
];

export function neuralAi(rule: Rule): AIFactory {
  const limit = visits;
  const budget = searchSettings('访问次数', { ...limit, type: 'int', label: '访问次数',
    description: '每次搜索一条分支，起始局面计一次。' });
  const settings = [...modes, ...budget.map(def => ({ ...def, visibleWhen: (s: Settings) =>
    s['mode'] !== 'policy' && def.visibleWhen?.(s) !== false })), ...tuning];
  return {
    id: 'gnn', name: '神经网络',
    description: '用神经网络搜索走法，双头模型也可直接选点。',
    settings: () => settings,
    create(options, context, rng = randomRng()) {
      const id = String(options['model'] ?? 'auto');
      const direct = options['mode'] === 'policy';
      const { amount, timeLimitMs } = searchBudget(options, limit);
      return {
        async selectMove(state, player) {
          requireCurrent(rule, state, player);
          if (!context?.loadModel || !MODEL_ID.test(id)) throw new Error('请选择可用的模型。');
          const predict = await context.loadModel(id);
          const result = await neuralSearch(rule, state, predict, {
            mode: direct ? 'policy' : 'puct', limit: amount, timeLimitMs, rng, cache: context.cache,
            exploration: readNumber(options, exploration.key, exploration.default, exploration.min, exploration.max),
            temperature: readNumber(options, TEMPERATURE.key, TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max),
          });
          if (readNoteInfo(options)) {
            const mode = direct ? '直接选点' : `PUCT 访问 ${result.visits} 次`;
            const reuse = result.reused ? `沿用 ${result.reused} 次，` : '';
            const shared = result.shared ? `对称复用 ${result.shared} 次，` : '';
            context.note?.(`神经网络 · ${id} · ${mode}，${reuse}${shared}模型分析 ${result.predictions} 次，用时 ${Math.round(result.elapsed)} 毫秒。`);
          }
          return result.move;
        },
      };
    },
  };
}
