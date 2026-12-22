import { exploration, visits } from './ai/neural';
import { formatPercent1 } from './format';
import type { SettingDef, Settings, WinRateBudget } from './types';
import { DEFAULT_PLAYOUTS, DEFAULT_TIME_LIMIT_MS, MAX_PLAYOUTS, worstCaseError95 } from './winRate';

export const FAIRNESS_BATCH = 2048;

const errorTargets = [.05, .04, .03, .025, .02, .015, .01, .009, .008, .007, .006, .005, .004, .003, .002, .001, 0]
  .map(value => ({ value, label: value === 0 ? '持续评估' : '±' + formatPercent1(value) }));

function limits(neural: boolean): SettingDef[] {
  const key = neural ? 'puctLimit' : 'winRateLimit';
  const visible = (s: Settings) => neural ? s['winRateSearch'] === 'puct' : s['winRateMethod'] === 'quick';
  return [
    {
      key, label: '评估上限', type: 'select', default: 'both', visibleWhen: visible,
      options: [
        { value: 'both', label: '时间和次数' },
        { value: 'time', label: '按时间自动' },
        { value: 'work', label: '固定次数' },
      ],
      description: value => value === 'work' ? '次数固定，耗时随设备和局面变化。'
        : value === 'both' ? '达到任一上限就停止。'
        : neural ? `自动调节，每个局面最多访问 ${visits.max} 次。`
        : '自动调节，每个局面最多模拟 100 万次。',
    },
    {
      key: neural ? 'puctTimeLimitMs' : 'winRateTimeLimitMs', label: '每个局面限时（毫秒）', type: 'int',
      default: DEFAULT_TIME_LIMIT_MS, min: 1, max: 60_000, visibleWhen: s => visible(s) && s[key] !== 'work',
      description: neural ? '加载模型用时另计，最后一次推理可能略超时。' : '',
    },
  ];
}

const position: SettingDef[] = [
  ...limits(false),
  {
    key: 'winRatePlayouts', label: '模拟次数', type: 'int',
    default: DEFAULT_PLAYOUTS, min: 1, max: MAX_PLAYOUTS,
    visibleWhen: s => s['winRateMethod'] === 'quick' && s['winRateLimit'] !== 'time',
    description: value => {
      const half = worstCaseError95(Number(value));
      return half === null ? '' : `若完成设定次数且各次模拟相互独立，胜率为 50% 时的近似 95% 抽样误差为 ±${formatPercent1(half)}。`;
    },
  },
  {
    key: 'winRatePairs', label: '每个局面的对弈组数', type: 'int',
    default: 16, min: 1, max: 1000, visibleWhen: s => s['winRateMethod'] === 'duel',
    description: value => `每组两局，第二局交换双方。每个局面共对弈 ${Number(value) * 2} 局。`,
  },
];
function evaluation(prefix: 'winRate' | 'fairness' | 'heatmap') {
  const continuous = prefix !== 'winRate';
  const map = prefix === 'heatmap';
  const engine = prefix + 'Engine', model = prefix + 'Model';
  const method = prefix + 'Method', search = prefix + 'Search';
  const advanced = continuous ? 'verify' : 'puct';
  const batch: SettingDef = {
    key: prefix + 'Playouts', label: map ? '每格每批模拟次数' : '每批模拟次数', type: 'int',
    default: map ? 256 : FAIRNESS_BATCH, min: 32, max: 100_000,
    visibleWhen: s => s[method] === 'quick', description: '每批重新建树。次数越多，完成一批的用时越长。',
  };
  const mcts: SettingDef[] = [
    {
      key: method, label: '评估方式', type: 'select', default: 'quick',
      options: [{ value: 'quick', label: '快速模拟' }, { value: 'duel', label: '逐手对弈' }],
      description: mode => mode === 'duel' ? '每步重新运行 MCTS。两局一组，第二局换边。'
        : 'MCTS 在同一棵搜索树上反复探索，再用简单策略和随机选点下到终局。',
    },
    {
      key: prefix + 'MovePlayouts', label: '每步模拟次数', type: 'int',
      default: 500, min: 1, max: 24_000, visibleWhen: s => s[method] === 'duel',
      description: '双方使用相同的搜索上限。棋盘越大、次数越多，完成一局越慢。',
    },
    ...continuous ? [batch] : position,
  ];
  const gnn: SettingDef[] = [
    {
      key: search, label: '评估方式', type: 'select', default: prefix === 'fairness' ? 'verify' : 'value',
      options: [{ value: 'value', label: '直接预测' }, { value: advanced, label: continuous ? '预测并对弈' : '引导搜索' }],
      description: mode => mode === 'value' ? '模型一次给出先手胜、和棋和后手胜的概率。'
        : continuous ? '先显示模型预测，再用模型引导双方逐手对弈。两局一组，第二局换边。'
        : '用模型引导 PUCT 搜索，综合沿途各局面的预测和已知结果。',
    },
    ...continuous ? [] : limits(true),
    {
      ...visits, key: prefix + 'Visits', label: continuous ? '每步访问次数' : '访问次数', type: 'int',
      default: continuous ? 16 : visits.default, max: continuous ? 256 : visits.max,
      visibleWhen: s => s[search] === advanced && (continuous || s['puctLimit'] !== 'time'),
      description: '起始局面计一次。次数越多，搜索用时通常越长。',
    },
    { ...exploration, key: prefix + 'Exploration', visibleWhen: s => s[search] === advanced },
  ];
  const shared: SettingDef[] = continuous ? [{
    key: prefix + 'Tolerance', label: map ? '每格目标误差' : '目标误差', type: 'select',
    default: map ? 0.02 : 0.01,
    options: errorTargets,
    visibleWhen: s => s[engine] === 'mcts' || s[search] !== 'value',
    description: value => value === 0 ? '持续增加样本，结果稳定后仍会计算。可随时暂停。'
      : '胜、和、负三项的近似 95% 抽样误差和近期波动均达标后自动停止。目标越小，用时越长。',
  }] : [
    { key: 'showSpecWinRate', label: '推演时也评估胜率', type: 'bool', default: false },
  ];
  const selector: SettingDef = {
    key: engine, label: '评估算法', type: 'select', default: 'mcts',
    options: [{ value: 'mcts', label: 'MCTS' }, { value: 'gnn', label: '神经网络' }, { value: 'off', label: '关闭' }],
  };
  const forEngine = (fields: SettingDef[], id: string) => fields.map(def => ({
    ...def, visibleWhen: (s: Settings) => s[engine] === id && def.visibleWhen?.(s) !== false,
  }));
  const all: SettingDef[] = [
    selector, ...forEngine(mcts, 'mcts'),
    ...forEngine([{ key: model, label: '模型', type: 'text', default: '' }, ...gnn], 'gnn'),
    ...shared,
  ];

  function budget(s: Settings): WinRateBudget {
    if (s[engine] === 'off') return { playouts: 0, timeLimitMs: 0 };
    if (s[engine] === 'gnn') {
      const mode = s[search] === advanced ? advanced : 'value';
      return {
        playouts: mode === 'verify' ? 2 : 0,
        timeLimitMs: mode === 'puct' && s['puctLimit'] !== 'work' ? Number(s['puctTimeLimitMs']) : 0,
        neural: {
          model: String(s[model]), mode,
          visits: mode === 'value' ? 1 : mode === 'puct' && s['puctLimit'] === 'time' ? visits.max : Number(s[prefix + 'Visits']),
          exploration: mode === 'value' ? exploration.default : Number(s[prefix + 'Exploration']),
        },
      };
    }
    if (s[method] === 'duel') return {
      playouts: continuous ? 2 : 2 * Number(s['winRatePairs']), timeLimitMs: 0, movePlayouts: Number(s[prefix + 'MovePlayouts']),
    };
    if (continuous) return { playouts: Number(s[batch.key]), timeLimitMs: 0 };
    return {
      playouts: s['winRateLimit'] === 'time' ? 0 : Number(s['winRatePlayouts']),
      timeLimitMs: s['winRateLimit'] === 'work' ? 0 : Number(s['winRateTimeLimitMs']),
    };
  }
  return { selector, method, model, search, mcts, gnn, shared, all, budget };
}

export const EVALUATIONS = {
  rates: evaluation('winRate'), fairness: evaluation('fairness'), heatmap: evaluation('heatmap'),
};
