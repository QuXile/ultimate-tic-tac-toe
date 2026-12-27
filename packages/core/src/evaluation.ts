import { strategySetting } from './ai/strategy';
import { exploration, visits } from './ai/neural';
import { SEARCH_MS_MAX } from './ai/util';
import { formatCount, formatMargin } from './format';
import type { SettingDef, Settings, WinRateBudget } from './types';
import { DEFAULT_PLAYOUTS, DEFAULT_TIME_LIMIT_MS, MAX_PLAYOUTS, worstCaseError95 } from './winRate';

export const FAIRNESS_BATCH = 2048;

const errorTargets = [.05, .04, .03, .025, .02, .015, .01, .009, .008, .007, .006, .005, .004, .003, .002, .001, .0005, .0002, .0001, 0]
  .map(value => ({ value, label: value === 0 ? '持续评估' : formatMargin(value) }));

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
        : neural ? `自动调节，每个局面最多访问 ${formatCount(visits.max)} 次。`
        : `自动调节，每个局面最多模拟 ${formatCount(MAX_PLAYOUTS)} 次。`,
    },
    {
      key: neural ? 'puctTimeLimitMs' : 'winRateTimeLimitMs', label: '每个局面限时（毫秒）', type: 'int',
      default: DEFAULT_TIME_LIMIT_MS, min: 1, max: SEARCH_MS_MAX, visibleWhen: s => visible(s) && s[key] !== 'work',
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
      return half === null ? '' : `若完成设定次数且各次模拟相互独立，胜率为 50% 时的近似 95% 抽样误差为 ${formatMargin(half)}。`;
    },
  },
];
const pair: SettingDef = {
  key: 'winRatePairs', label: '每个局面的对弈组数', type: 'int', default: 16, min: 1, max: 4096,
  description: value => `每组两局，第二局换边。每个局面目标 ${Number(value) * 2} 局，调低目标时保留已完成的对局。`,
};
const engines = [{ value: 'mcts', label: 'MCTS' }, { value: 'gnn', label: '神经网络' }];

function evaluation(prefix: 'evaluation' | 'winRate' | 'fairness' | 'heatmap') {
  const common = prefix === 'evaluation';
  const positionOnly = prefix === 'winRate';
  const map = prefix === 'heatmap';
  const enabled = prefix + 'Enabled', engine = prefix + 'Engine', model = prefix + 'Model';
  const method = prefix + 'Method', search = prefix + 'Search', strength = prefix + 'MovePlayouts';
  const verification = positionOnly ? 'winRateDuelVisits' : prefix + 'Visits';
  const explore = prefix + 'Exploration', strategy = prefix + 'Strategy';
  const selector: SettingDef = {
    key: engine, label: '评估算法', type: 'select', default: common ? 'mcts' : 'default',
    options: common ? engines : [{ value: 'default', label: '跟随默认' }, ...engines],
  };
  const mcts: SettingDef[] = [
    { ...strategySetting('mcts'), key: strategy },
    {
      key: method, label: '评估方式', type: 'select', default: 'quick',
      options: [{ value: 'quick', label: '快速模拟' }, { value: 'duel', label: '逐手对弈' }],
      description: mode => mode === 'duel' ? '双方每步重新搜索，两局一组，第二局换边。'
        : '每批共用一棵搜索树，每次模拟都走到终局。适合快速了解形势。',
    },
    {
      key: strength, label: '每步模拟次数', type: 'int',
      default: 500, min: 1, max: 131_072, visibleWhen: s => s[method] === 'duel',
      description: '双方每步都用这个上限重新搜索。大棋盘或高次数下，一组对弈可能需要数分钟。',
    },
  ];
  const gnn: SettingDef[] = [
    {
      key: search, label: '评估方式', type: 'select', default: 'value',
      options: [
        { value: 'value', label: '直接预测' }, { value: 'verify', label: '逐手对弈' },
        ...positionOnly ? [{ value: 'puct', label: '引导搜索' }] : [],
      ],
      description: mode => mode === 'value' ? (map ? '分别预测每个首步落点的胜、和、负概率。' : '预测胜、和、负概率。空盘时比较合法首步，取先手预计得分最高的一步。')
        : mode === 'verify' ? '用模型引导双方逐手对弈。两局一组，第二局换边。'
        : '用模型引导 PUCT 搜索，综合沿途各局面的预测和已知结果。',
    },
    {
      ...visits, key: verification, type: 'int', label: '每步访问次数', default: 16, max: 1024,
      visibleWhen: s => s[search] === 'verify',
    },
    { ...exploration, key: explore, visibleWhen: s => s[search] !== 'value' },
  ];
  const tolerance: SettingDef = {
    key: prefix + 'Tolerance', label: map ? '每格目标误差' : '目标误差', type: 'select',
    default: map ? 0.02 : 0.01, options: errorTargets,
    description: value => value === 0 ? '持续增加样本，结果稳定后仍会计算。可随时暂停。'
      : '胜、和、负三项的近似 95% 抽样误差和近期波动均达标后自动停止。目标越小，用时越长。',
  };
  const batch: SettingDef = {
    key: prefix + 'Playouts', label: map ? '每格每批模拟次数' : '每批模拟次数', type: 'int',
    default: map ? 256 : FAIRNESS_BATCH, min: 16, max: 1_000_000,
    visibleWhen: s => s[method] === 'quick', description: '每批重新建树。大批次搜索更深，小批次更快更新。局面越大，耗时越长。',
  };
  const mctsBudget = common ? [] : positionOnly ? [...position, { ...pair, visibleWhen: (s: Settings) => s[method] === 'duel' }] : [batch];
  const neuralBudget: SettingDef[] = common ? [] : positionOnly ? [
    ...limits(true),
    { ...visits, key: 'winRateVisits', default: 128, label: '访问次数', type: 'int', visibleWhen: s => s[search] === 'puct' && s['puctLimit'] !== 'time' },
    { ...pair, visibleWhen: s => s[search] === 'verify' },
  ] : [];
  const shared: SettingDef[] = common ? [] : positionOnly ? [
    { key: 'showSpecWinRate', label: '推演时也评估胜率', type: 'bool', default: false },
  ] : [tolerance];
  const all: SettingDef[] = [
    ...common ? [] : [{ key: enabled, label: '开启评估', type: 'bool' as const, default: true }],
    selector, { key: model, label: '模型', type: 'text', default: '', visibleWhen: s => s[engine] === 'gnn' },
    ...[...mcts, ...gnn, ...mctsBudget, ...neuralBudget.filter(d => d.key !== pair.key), ...shared].map(def => ({
      ...def,
      visibleWhen: (s: Settings) => (common || !!s[enabled]) && fields(s).some(f => f.key === def.key && f.visibleWhen?.(s) !== false),
    })),
  ];

  function snapshot(s: Settings): Settings {
    if (s['evaluationEngine'] === 'gnn') return {
      [engine]: 'gnn', [model]: s['evaluationModel']!, [search]: s['evaluationSearch']!,
      [verification]: s['evaluationVisits']!, [explore]: s['evaluationExploration']!,
    };
    return { [engine]: 'mcts', [strategy]: s['evaluationStrategy']!, [method]: s['evaluationMethod']!, [strength]: s['evaluationMovePlayouts']! };
  }

  function resolve(raw: Settings) {
    const follows = raw[engine] === 'default';
    const values = follows ? { ...raw, ...snapshot(raw) } : raw;
    const neural = values[engine] === 'gnn';
    const mode = values[neural ? search : method];
    return { values, follows, neural, mode, on: common || raw[enabled] === true };
  }

  function fields(raw: Settings) {
    const { values, follows, neural, mode } = resolve(raw);
    const costs = [...neural ? neuralBudget : mctsBudget, ...!positionOnly && mode === 'value' ? [] : shared];
    if (!follows) return [...neural ? gnn : mcts, ...costs];
    return costs.map(def => def.visibleWhen
      ? { ...def, visibleWhen: (s: Settings) => def.visibleWhen!({ ...s, [method]: values[method]!, [search]: values[search]! }) }
      : def);
  }

  function budget(raw: Settings): WinRateBudget {
    const { values: s, neural, mode, on } = resolve(raw);
    if (!on) return { playouts: 0, timeLimitMs: 0 };
    const games = positionOnly ? 2 * Number(s['winRatePairs']) : 2;
    if (neural) {
      const puct = mode === 'puct';
      return {
        playouts: mode === 'verify' ? games : 0,
        timeLimitMs: puct && s['puctLimit'] !== 'work' ? Number(s['puctTimeLimitMs']) : 0,
        neural: {
          model: String(s[model]), mode: puct ? 'puct' : mode === 'verify' ? 'verify' : 'value',
          visits: mode === 'value' ? 1 : !puct ? Number(s[verification])
            : s['puctLimit'] === 'time' ? visits.max : Number(s['winRateVisits']),
          exploration: mode === 'value' ? exploration.default : Number(s[explore]),
        },
      };
    }
    const policy = s[strategy] && s[strategy] !== 'auto' ? { strategy: String(s[strategy]) } : {};
    if (mode === 'duel') return { ...policy, playouts: games, timeLimitMs: 0, movePlayouts: Number(s[strength]) };
    if (!positionOnly) return { ...policy, playouts: Number(s[batch.key]), timeLimitMs: 0 };
    return {
      ...policy, playouts: s['winRateLimit'] === 'time' ? 0 : Number(s['winRatePlayouts']),
      timeLimitMs: s['winRateLimit'] === 'work' ? 0 : Number(s['winRateTimeLimitMs']),
    };
  }
  return { engine, enabled, method, model, strategy, all, snapshot, resolve, fields, budget };
}

export const DEFAULT_EVALUATION = evaluation('evaluation');
export const EVALUATIONS = {
  rates: evaluation('winRate'), fairness: evaluation('fairness'), heatmap: evaluation('heatmap'),
};
