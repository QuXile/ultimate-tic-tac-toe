import { strategySetting } from './ai/strategy';
import { exploration, visits } from './ai/neural';
import { formatMargin } from './format';
import type { SettingDef, Settings, WinRateBudget } from './types';

export const FAIRNESS_BATCH = 2048;

const errorTargets = [.05, .04, .03, .025, .02, .015, .01, .009, .008, .007, .006, .005, .004, .003, .002, .001, .0005, .0002, .0001, 0]
  .map(value => ({ value, label: value === 0 ? '持续评估' : formatMargin(value) }));

const engines = [{ value: 'mcts', label: 'MCTS' }, { value: 'gnn', label: '神经网络' }];

function evaluation(prefix: 'fairness' | 'heatmap') {
  const map = prefix === 'heatmap';
  const enabled = prefix + 'Enabled', engine = prefix + 'Engine', model = prefix + 'Model';
  const method = prefix + 'Method', search = prefix + 'Search', strength = prefix + 'MovePlayouts';
  const verification = prefix + 'Visits';
  const explore = prefix + 'Exploration', strategy = prefix + 'Strategy';
  const selector: SettingDef = {
    key: engine, label: '评估算法', type: 'select', default: 'mcts', options: engines,
  };
  const mcts: SettingDef[] = [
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
      ],
      description: mode => mode === 'value' ? (map ? '分别预测每个首步落点的胜、和、负概率。' : '预测胜、和、负概率。空盘时比较合法首步，取先手预计得分最高的一步。')
        : '用模型引导双方逐手对弈。两局一组，第二局换边。',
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
    visibleWhen: s => s[engine] !== 'gnn' || s[search] !== 'value',
    description: value => value === 0 ? '持续增加样本，结果稳定后仍会计算。可随时暂停。'
      : '胜、和、负三项的近似 95% 抽样误差和近期波动均达标后自动停止。目标越小，用时越长。',
  };
  const batch: SettingDef = {
    key: prefix + 'Playouts', label: map ? '每格每批模拟次数' : '每批模拟次数', type: 'int',
    default: map ? 256 : FAIRNESS_BATCH, min: 16, max: 1_000_000,
    visibleWhen: s => s[method] === 'quick', description: '每批重新建树。大批次搜索更深，小批次更快更新。局面越大，耗时越长。',
  };
  const fields = { mcts: [...mcts, batch], gnn };
  function forEngine(id: keyof typeof fields): SettingDef[] {
    return fields[id].map(def => ({
      ...def, visibleWhen: (s: Settings) => s[engine] === id && def.visibleWhen?.(s) !== false,
    }));
  }
  const all: SettingDef[] = [
    { key: enabled, label: '开启评估', type: 'bool', default: true }, selector,
    { key: model, label: '模型', type: 'text', default: 'auto', visibleWhen: s => s[engine] === 'gnn' },
    { ...strategySetting('mcts'), key: strategy, visibleWhen: s => s[engine] === 'mcts' },
    ...forEngine('mcts'), ...forEngine('gnn'), tolerance,
  ];

  function budget(s: Settings): WinRateBudget {
    if (!s[enabled]) return { playouts: 0, timeLimitMs: 0 };
    if (s[engine] === 'gnn') {
      const duel = s[search] === 'verify';
      return {
        playouts: duel ? 2 : 0, timeLimitMs: 0,
        neural: {
          model: String(s[model]), mode: duel ? 'verify' : 'value',
          visits: duel ? Number(s[verification]) : 1,
          exploration: duel ? Number(s[explore]) : exploration.default,
        },
      };
    }
    const policy = s[strategy] === 'auto' ? {} : { strategy: String(s[strategy]) };
    return s[method] === 'duel'
      ? { ...policy, playouts: 2, timeLimitMs: 0, movePlayouts: Number(s[strength]) }
      : { ...policy, playouts: Number(s[batch.key]), timeLimitMs: 0 };
  }
  return {
    engine, enabled, method, search, model, strategy, all, fields, tolerance, budget,
    movePlayouts: strength, visits: verification, exploration: explore,
  };
}

export const EVALUATIONS = { fairness: evaluation('fairness'), heatmap: evaluation('heatmap') };
