import {
  checkSettings, PROOF_FEATURES, modelExploration, modelIssue, strategyIssue, strategySetting, resolveStrategy, resolveModel, withDefaults,
  type ModelSet, type ProofGoal, type RatingMethod, type RatingPolicy, type SettingDef, type Settings,
} from '@uttt/core';
import type { IdleGoal, Preference } from './idleAnalysis';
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

export const proofGoals = { steps: '胜负和与步数', full: '完整求解', outcome: '仅胜负和' } as const;
export const idleGoals = { rating: '评级优先', ...proofGoals };
export const preferences = { balanced: '均衡', proof: '求解优先', ai: '估算优先' } as const;
export const proofGoal = (s: Settings) => s['goal'] as ProofGoal;
export const idleGoal = (s: Settings) => s['idleGoal'] === 'follow' ? proofGoal(s) : s['idleGoal'] as IdleGoal;
export const idlePreference = (s: Settings) => s['idlePriority'] as Preference;
export function distanceGoal(s: Settings): ProofGoal {
  const first = s['prove'] || !s['idleProof'] ? proofGoal(s) : 'outcome';
  const extra = s['idleProof'] ? idleGoal(s) : 'outcome';
  if (first === 'full' || extra === 'full') return 'full';
  return first === 'steps' || extra === 'steps' ? 'steps' : 'outcome';
}
export const hasSteps = (s: Settings) => distanceGoal(s) !== 'outcome';
const canDeepen = (s: Settings) => s['engine'] === 'mcts' || s['mode'] === 'puct';
export const idleAI = (s: Settings) => !!s['idleAI'] && canDeepen(s);

export const propagate = flag('propagate', '反向更新证明结果', false,
  '沿本分支从后往前，用后一步所有合法应手的证明更新实着。遇到未分析的步骤即停止。关闭后恢复直接证明。');

export const initialFields = [
  choice('auto', '自动初评', [['each', '每次落子后'], ['end', '对局结束后'], ['off', '仅手动']],
    '胜率、落子建议与评级共用初评结果。仅手动时也可点击空白的胜率条分析当前局面。'),
  choice('limit', '用时分配', [['step', '每步限时'], ['total', '总计限时'], ['work', '固定计算量']]),
  { ...integer('stepMs', '每步上限（毫秒）', 500, 50, 60_000), visibleWhen: (s: Settings) => s['limit'] === 'step' },
  { ...integer('totalSec', '总用时（秒）', 30, 1, 3600, '本批剩余时间由待分析步骤均分。暂停不计时。'),
    visibleWhen: (s: Settings) => s['limit'] === 'total' },
  { ...choice('schedule', '估算与求解', [['parallel', '同时计算'], ['serial', '依次计算']],
    '同时计算时两路共用同一段时间。依次计算时先求解，剩余时间用于估算。'), visibleWhen: (s: Settings) => !!s['prove'] },
  { ...integer('share', '求解用时占比（%）', 50, 5, 95),
    visibleWhen: (s: Settings) => !!s['prove'] && s['schedule'] === 'serial' && s['limit'] !== 'work' },
];

const goals = Object.entries(proofGoals);
export const proofFields: SettingDef[] = [
  flag('prove', '初评时求解', true, '独立搜索到终局。关闭后仍识别一步终局与引导搜索得到的证明。'),
  { ...choice('goal', '初评目标', goals), visibleWhen: s => !!s['prove'] },
  { ...integer('proofNodes', '每步节点上限', 2_000_000, 1_000, 256_000_000,
    '初评时所有候选共享，先到时间或节点上限就停止。'), visibleWhen: s => !!s['prove'] },
  flag('idleProof', '续算时求解', true, '可只在空闲或手动深入分析时补充证明。'),
  { ...choice('idleGoal', '续算目标', [['follow', '沿用初评目标'], ['rating', '评级优先'], ...goals]),
    visibleWhen: s => !!s['idleProof'] },
  { ...integer('idleSec', '每步追加上限（秒）', 30, 0, 86_400,
    '所有候选共享，只计追加求解用时。0 表示不限时，可能长期占用处理器。提高上限后可继续。'), visibleWhen: s => !!s['idleProof'] },
];

// 预设只包含预算，不能改动计算方式、求解开关或目标。
export const ratingTime = [...initialFields, ...proofFields].filter(d => ['limit', 'stepMs', 'totalSec', 'proofNodes'].includes(d.key));

export const idleFields: SettingDef[] = [
  choice('idle', '自动续算范围', [['off', '关闭'], ['current', '当前一步'], ['branch', '当前分支']],
    '只加深已有初评的局面。关闭后仍可手动深入。'),
  { ...choice('idleWhen', '自动续算时机', [['paused', '暂停或终局'], ['end', '仅终局后'], ['always', '也允许行棋时']]),
    visibleWhen: s => s['idle'] !== 'off' },
  { ...choice('idlePriority', '计算偏好', Object.entries(preferences),
    '两项都有任务时，均衡各用一半时间，优先项约用四分之三。只剩一项时独用。'),
    visibleWhen: s => !!s['idleProof'] && idleAI(s) },
  { ...flag('idleAI', 'AI 深入搜索', false, '各候选完成同一轮搜索后一起更新估计。初看与已有证明始终保留。'),
    visibleWhen: canDeepen },
  { ...choice('idleFactor', '搜索强度上限', [['2', '2 倍'], ['4', '4 倍'], ['8', '8 倍'], ['16', '16 倍']],
    '按每个落点设置的模拟或访问上限计算倍数。受引擎上限和已有概率校准范围限制。'), default: '8', visibleWhen: idleAI },
  { ...integer('idleAISeconds', '每步追加上限（秒）', 5, 1, 120,
    '各轮搜索共享时间，求解用时另计。时间或强度达到上限即停止。'), visibleWhen: idleAI },
  { ...flag('idleStable', '稳定后自动停止', false, '首选与评级连续两轮不变、估分变化不超过 1 分，且复核差距不超过 2.5 分时可提前停止。稳定仍属估计。'),
    visibleWhen: idleAI },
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

const all: SettingDef[] = [
  ...initialFields, ...proofFields, ...idleFields, propagate, ...rateFields, ...markFields, ...gradingFields, ...Object.values(engineFields).flat(),
  choice('engine', '分析方法', ratingEngines.map(e => [e.id, e.name])),
  strategySetting('mcts', 'mcts'),
  { key: 'gnn', label: '模型', type: 'text', default: 'auto' },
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
  return id === 'gnn' ? modelIssue(s['gnn'], models, undefined, 'rating') : strategyIssue(models.profile, 'mcts', s['mcts']);
}

export function ratingMethod(s: Settings, models: ModelSet): RatingMethod {
  if (s['engine'] === 'gnn') {
    const selected = resolveModel(models, s['gnn'], 'rating');
    const model = selected?.id ?? String(s['gnn']);
    const exploration = Number(s['exploration']) || modelExploration(selected?.heads);
    return { engine: 'gnn', model, exploration, symmetric: isSymmetricModel(model), visits: s['mode'] === 'value' ? 0 : Number(s['visits']) };
  }
  return {
    engine: 'mcts', strategy: resolveStrategy(models.profile, 'mcts', s['mcts'], 'rating')?.id ?? String(s['mcts']),
    iterations: Number(s['iterations']),
    weakIterations: Number(s['weakIterations']),
  };
}

export function ratingPolicy(s: Settings): RatingPolicy {
  return { distances: hasSteps(s), reversal: s['brilliant'] ? Number(s['reversal']) / 100 : 0, tolerance: Number(s['tolerance']) / 100 };
}

export function timeLabel(s: Settings) {
  if (s['limit'] === 'work') return '固定计算量';
  return s['limit'] === 'total' ? '总计 ' + s['totalSec'] + ' 秒' : '每步 ' + s['stepMs'] + ' 毫秒';
}
