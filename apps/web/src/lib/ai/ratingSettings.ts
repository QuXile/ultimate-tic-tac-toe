import {
  checkSettings, PROOF_FEATURES, modelExploration, modelIssue, strategyIssue, STRATEGIES, STRATEGY_IDS, withDefaults,
  type ModelSet, type RatingMethod, type RatingPolicy, type SettingDef, type Settings,
} from '@uttt/core';
import { isSymmetricModel } from '../../../models/catalog';

const flag = (key: string, label: string, initial: boolean, description?: string): SettingDef =>
  ({ key, label, type: 'bool', default: initial, description });
const integer = (key: string, label: string, initial: number, min: number, max: number, description?: string): SettingDef =>
  ({ key, label, type: 'int', default: initial, min, max, description });
const choice = (key: string, label: string, pairs: string[][], description?: string): SettingDef => ({
  key, label, type: 'select', default: pairs[0]![0]!, description,
  options: pairs.map(([value, name]) => ({ value: value!, label: name! })),
});

export const ratingEngines = [
  { id: 'mcts', name: 'MCTS' }, { id: 'gnn', name: '神经网络' },
] as const;

export const autoFields = [
  choice('auto', '自动分析', [['each', '每次落子后'], ['end', '对局结束后'], ['off', '仅手动']],
    '一次分析同时用于胜率、建议与评级。选「仅手动」时，可点击空白的胜率条分析当前局面。请求过建议的步骤也会保留结果。'),
  flag('propagate', '反向更新证明结果', false, '沿本分支从后往前，用已证明的应手更新实着的结果和步数。遇到未分析的步骤即停止。关闭后恢复原分析。'),
];

export const rateFields = [
  flag('rates', '显示胜率', true, '对局栏、棋谱、图表与导出共用此开关。关闭后仍可分析着法。'),
  flag('preferProof', '优先显示已证结果', true, '开启后，已证必胜、必和或必负会覆盖估计值。关闭后标出已有证明，优先显示 AI 估计。终局始终显示实际结果。'),
  flag('trialRates', '显示推演胜率', false, '只影响推演新增的步骤。'),
];

export const markFields = [
  flag('live', '对局中显示评级', false, '关闭时，已下的着法只在终局后显示评级。胜率和落子建议不受影响。'),
  flag('history', '在棋谱中标记', true),
  choice('board', '已落子标记', [['key', '仅关键着'], ['all', '全部'], ['last', '当前一步'], ['off', '不显示']],
    '关键着包括妙手、最快胜、最长抵抗、失误和严重失误。'),
];

export const ratingTime: SettingDef[] = [
  choice('limit', '用时分配', [['step', '每步限时'], ['total', '总计限时'], ['work', '固定计算量']]),
  { ...integer('stepMs', '每步上限（毫秒）', 500, 50, 60_000), visibleWhen: s => s['limit'] === 'step' },
  { ...integer('totalSec', '总用时（秒）', 30, 1, 3600, '本批剩余时间由待分析步骤均分。暂停不计时，单独分析一步或请求建议可用全部时间。'),
    visibleWhen: s => s['limit'] === 'total' },
  flag('prove', '精确求解', true, '独立搜索到终局。关闭后仍识别一步终局和引导搜索已证明的结果。'),
  { ...choice('goal', '求解目标', [['steps', '胜负与步数'], ['outcome', '仅胜负']],
    '优先证明胜、和、负，再求最快胜、最长抵抗和保和步数。仅胜负时不再追查步数，也不显示皇冠。'), visibleWhen: s => !!s['prove'] || s['engine'] === 'gnn' && s['mode'] === 'puct' },
  { ...choice('schedule', '运行方式', [['parallel', '同时计算'], ['serial', '依次计算']],
    '同时计算时两路共用同一段时间。设备负担较重时可改为依次计算。'), visibleWhen: s => !!s['prove'] },
  { ...integer('share', '终局用时占比（%）', 50, 5, 95, '先求解终局，省下的时间留给估算。'),
    visibleWhen: s => !!s['prove'] && s['schedule'] === 'serial' && s['limit'] !== 'work' },
  { ...integer('proofNodes', '每步求解节点上限', 2_000_000, 1_000, 256_000_000,
    '所有候选共用。限时模式下，先到时间或节点上限就停止。'), visibleWhen: s => !!s['prove'] },
];

const optimizations = [
  [PROOF_FEATURES.table, '置换表', '最多 9 宫、求解上限至少 4,096 节点时复用相同局面的证明。'],
  [PROOF_FEATURES.macro, '大盘成线剪枝', '只比大盘连线，先成线归属且双方随即禁落。可提前排除不能再赢的路线。'],
  [PROOF_FEATURES.points, '宫内分差剪枝', '仅计宫内线、无禁落、同号指引且满宫即结算。落后方拿满剩余分也追不上时，提前确认胜负。'],
  [PROOF_FEATURES.cross, '跨宫落点排序', '等权计宫内线和跨宫线、无禁落、同号指引且满宫即结算。优先看能结算或挡线的着法。'],
  [PROOF_FEATURES.bits, '跨宫位图计数', '3 × 3 连三且跨宫线只影响终局比较时，按行合并计数。'],
] as const;

export function solverInfo(flags: number) {
  return optimizations.map(([bit, name, description]) => ({ name, description, active: !!(bit & flags) }));
}

export const engineFields: Record<RatingMethod['engine'], SettingDef[]> = {
  mcts: [
    integer('iterations', '每个落点模拟上限', 32_768, 256, 8_000_000, '两组独立模拟会交叉核对。时间不足时，只采用各落点都算完的轮次。'),
    integer('weakIterations', '初看模拟上限', 512, 16, 16_384, '初看分四组，至少三组都低估实着才可能判为妙手。限时模式会按实测速度缩减次数，仅完成初看时可暂选，不计分。'),
    flag('calibrate', '概率校准', true, '用强 AI 实战修正快速模拟的偏差。只在适用的规则和模拟次数下生效。'),
  ],
  gnn: [
    choice('mode', '评估方法', [['puct', '引导搜索'], ['value', '直接预测']],
      '引导搜索复用直接预测，在同一棵树的半程和结束时复查。时间不足时采用所有落点都完成的轮次。'),
    { ...integer('visits', '每个落点访问上限', 32, 4, 16_384), visibleWhen: s => s['mode'] === 'puct' },
    { key: 'exploration', type: 'float', label: '探索系数', default: 0, min: 0, max: 10,
      visibleWhen: s => s['mode'] === 'puct', description: '设为 0 自动匹配模型。调高后更愿意尝试访问较少的走法。' },
  ],
};

export const gradingFields: SettingDef[] = [
  flag('brilliant', '识别妙手', true, '初看低估，复查后独占最佳，且明显好于初看首选。浅层和深层只在各自内部比较。'),
  { ...integer('reversal', '反转门槛（分）', 10, 5, 40, '初看落后和复查领先都须达到此值。MCTS 还要求至少三组初看落后此值的一半。'),
    visibleWhen: s => !!s['brilliant'] },
  integer('tolerance', '复核容差（分）', 6, 1, 20, '两次复查的损失相差超过此值时暂不评级。已证明的结论不受影响。'),
];

const strategies = [['auto', '自动匹配'], ...STRATEGY_IDS.map(id => [id, STRATEGIES[id][1]])];
const all: SettingDef[] = [
  ...autoFields, ...rateFields, ...markFields, ...ratingTime, ...gradingFields, ...Object.values(engineFields).flat(),
  choice('engine', '分析方法', ratingEngines.map(e => [e.id, e.name])),
  choice('mcts', '模拟策略', strategies),
  { key: 'gnn', label: '模型', type: 'text', default: '' },
];

export const ratingDefaults = withDefaults(all, {});
export function checkedRating(input: Settings) {
  const { values, errors } = checkSettings(all, input);
  const issues = { ...errors };
  if (Number(values['weakIterations']) * 4 > Number(values['iterations'])) issues['weakIterations'] = '初看次数不能超过模拟上限的四分之一。';
  return { values, errors: issues, ok: !Object.keys(issues).length };
}

export function ratingIssue(s: Settings, models: ModelSet) {
  const id = s['engine'];
  return id === 'gnn' ? modelIssue(s['gnn'], models) : strategyIssue(models.profile, 'mcts', s['mcts']);
}

export function ratingMethod(s: Settings, models: ModelSet): RatingMethod {
  if (s['engine'] === 'gnn') {
    const model = String(s['gnn']);
    const exploration = Number(s['exploration']) || modelExploration(models.available.find(m => m.id === model)?.heads);
    return { engine: 'gnn', model, exploration, symmetric: isSymmetricModel(model), visits: s['mode'] === 'value' ? 0 : Number(s['visits']) };
  }
  return {
    engine: 'mcts', strategy: String(s['mcts']), iterations: Number(s['iterations']),
    weakIterations: Number(s['weakIterations']),
  };
}

export function ratingPolicy(s: Settings): RatingPolicy {
  return { distances: s['goal'] !== 'outcome', reversal: s['brilliant'] ? Number(s['reversal']) / 100 : 0, tolerance: Number(s['tolerance']) / 100 };
}

export function timeLabel(s: Settings) {
  if (s['limit'] === 'work') return '固定计算量';
  return s['limit'] === 'total' ? '总计 ' + s['totalSec'] + ' 秒' : '每步 ' + s['stepMs'] + ' 毫秒';
}
