import { visits } from './ai/neural';
import { formatMargin } from './format';
import type { SettingDef, Settings, WinRateBudget } from './types';

export const FAIRNESS_BATCH = 2048;

const errorTargets = [.05, .04, .03, .025, .02, .015, .01, .009, .008, .007, .006, .005, .004, .003, .002, .001, .0005, .0002, .0001, 0]
  .map(value => ({ value, label: value === 0 ? '持续评估' : formatMargin(value) }));

function evaluation(prefix: 'fairness' | 'heatmap') {
  const map = prefix === 'heatmap';
  const enabled = prefix + 'Enabled';
  const method = prefix + 'Method', search = prefix + 'Search', strength = prefix + 'MovePlayouts';
  const verification = prefix + 'Visits';
  const mcts: SettingDef[] = [
    {
      key: method, label: '评估方式', type: 'select', default: 'quick',
      options: [{ value: 'quick', label: '快速模拟' }, { value: 'duel', label: '逐手对弈' }],
      description: mode => mode === 'duel' ? '每步重新搜索，两局一组换边。'
        : '每批共用一棵搜索树，模拟至终局。',
    },
    {
      key: strength, label: '每步模拟次数', type: 'int',
      default: 500, min: 1, max: 131_072, visibleWhen: s => s[method] === 'duel',
      description: '大棋盘或高次数下，每组可能耗时数分钟。',
    },
  ];
  const gnn: SettingDef[] = [
    {
      key: search, label: '评估方式', type: 'select', default: 'value',
      options: [
        { value: 'value', label: '直接预测' }, { value: 'verify', label: '逐手对弈' },
      ],
      description: mode => mode === 'value' ? (map ? '逐格预测胜、和、负概率。' : '按先手预计得分最高的合法首步预测。')
        : '模型引导搜索，两局一组换边。',
    },
    {
      ...visits, key: verification, type: 'int', label: '每步访问次数', default: 16, max: 1024,
      visibleWhen: s => s[search] === 'verify',
    },
  ];
  const tolerance: SettingDef = {
    key: prefix + 'Tolerance', label: map ? '每格目标误差' : '目标误差', type: 'select',
    default: map ? 0.02 : 0.01, options: errorTargets,
    description: value => value === 0 ? '持续计算，直至手动暂停。'
      : '胜、和、负的近似 95% 抽样误差和近期波动均达标后停止。',
  };
  const batch: SettingDef = {
    key: prefix + 'Playouts', label: map ? '每格每批模拟次数' : '每批模拟次数', type: 'int',
    default: map ? 256 : FAIRNESS_BATCH, min: 16, max: 1_000_000,
    visibleWhen: s => s[method] === 'quick', description: '每批重新建树。大批次搜得深，小批次更新快。',
  };
  const fields = { mcts: [...mcts, batch], gnn };
  const all: SettingDef[] = [
    { key: enabled, label: '开启评估', type: 'bool', default: true },
    ...fields.mcts, ...fields.gnn, tolerance,
  ];

  // 跟随只取方式和每步强度。开关、每批次数和误差属于各自的任务。
  function effective(raw: Settings): Settings {
    if (!map || raw['separateHeatmap']) return raw;
    return {
      ...raw, [method]: raw['fairnessMethod']!, [strength]: raw['fairnessMovePlayouts']!,
      [search]: raw['fairnessSearch']!, [verification]: raw['fairnessVisits']!,
    };
  }

  function budget(raw: Settings, shared: Settings): WinRateBudget {
    if (!raw[enabled]) return { playouts: 0, timeLimitMs: 0 };
    const s = effective(raw);
    if (shared['engine'] === 'gnn') {
      const duel = s[search] === 'verify';
      return {
        playouts: duel ? 2 : 0, timeLimitMs: 0,
        neural: {
          model: String(shared['gnn'] ?? 'auto'), mode: duel ? 'verify' : 'value',
          visits: duel ? Number(s[verification]) : 1,
          exploration: duel ? Number(shared['exploration'] ?? 0) : 0,
        },
      };
    }
    const strategy = shared['mcts'] ?? 'auto';
    const policy = strategy === 'auto' ? {} : { strategy: String(strategy) };
    return s[method] === 'duel'
      ? { ...policy, playouts: 2, timeLimitMs: 0, movePlayouts: Number(s[strength]) }
      : { ...policy, playouts: Number(s[batch.key]), timeLimitMs: 0 };
  }
  return { enabled, method, search, all, fields, batch, tolerance, effective, budget };
}

export const EVALUATIONS = { fairness: evaluation('fairness'), heatmap: evaluation('heatmap') };

export const OPENING_SETTINGS: readonly SettingDef[] = [
  { key: 'separateHeatmap', label: '单独设置热力图', type: 'bool', default: false },
  ...Object.values(EVALUATIONS).flatMap(profile => profile.all),
];
