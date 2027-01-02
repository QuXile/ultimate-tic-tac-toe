import {
  checkSettings, formatElapsed, modelExploration, modelIssue, searchSetting, searchPlan, resolveModel, withDefaults,
  type ModelSet, type ProofGoal, type RatingMethod, type RatingOptions, type RatingPolicy, type SettingDef, type Settings,
} from '@uttt/core';
import { serialReview } from './pageSchedule';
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

export const distanceGoal = (s: Settings): ProofGoal =>
  s['goal'] === 'off' || s['goal'] === 'outcome' ? 'outcome' : s['goal'] === 'full' ? 'full' : 'steps';
export const hasSteps = (s: Settings) => distanceGoal(s) !== 'outcome';
export const canRecheck = (s: Settings) => s['engine'] === 'mcts' || s['mode'] === 'puct';
export const canDeepen = (s: Settings) => s['goal'] !== 'off' || canRecheck(s);

export const automatic = choice('auto', '自动分析', [['each', '每次落子后'], ['end', '仅终局后'], ['off', '关闭']],
  '关闭后仍可手动分析。胜率、建议与评级共用初评。');
export const solver = choice('goal', '精确求解', [
  ['steps', '胜负和与步数'], ['outcome', '仅胜负和'], ['full', '完整求解'], ['off', '关闭'],
], '初评和深入共用目标。关闭后仍保留已有证明、一步终局和引导搜索中的证明。');
export const automation = choice('autoDeepen', '自动深入', [
  ['off', '关闭'], ['paused', '暂停或终局'], ['end', '仅终局后'],
], '仅在显示评级时处理本分支已有初评的局面。优先核实实着和最优结果。');
export const visibility = choice('visibility', '评级显示', [
  ['end', '终局后'], ['always', '始终'], ['off', '关闭'],
], '控制已落子的评级。胜率和建议单独设置。');
export const board = choice('board', '历史落子评级', [['key', '重点着法'], ['all', '全部'], ['off', '不常驻']],
  '重点包括关键着、妙手、失误、严重失误、已证损失、最快胜与最长抵抗。');
export const boardCurrent = flag('boardCurrent', '当前落子评级', true,
  '关闭后仍标出当前落子位置。');
export const boardHover = flag('boardHover', '悬停时补充评级', true,
  '悬停或键盘聚焦可查看隐藏的评级。小格仅在此时显示历史评级。');
export const banStyle = choice('banStyle', '禁落标识', [['hatch', '空格斜线'], ['icons', '逐格图标']],
  '斜线只在当前方禁落时显示，宫右下角标明禁落方。逐格图标始终标明禁落方。');
export const candidateStyle = choice('candidateStyle', '候选内容', [['score', '完整读数'], ['grade', '仅图标']],
  '完整读数包括 AI 估分和求解步数。小格仅显示图标。');
export const exact = flag('exactRates', '优先显示精确解', true,
  '优先采用精确结果或已证界限。关闭后优先看 AI 估算，终局仍显示实际结果。');
export const bothMarks = flag('bothMarks', '同时显示估计与求解', true,
  '候选上排为 AI，下排为求解。关闭后按「优先显示精确解」选一排，棋谱和分析页同步。');
export const showBlindSpots = flag('showBlindSpots', '标记 AI 盲点', true,
  '用警示眼标出已证有损失的 AI 首选。关闭后恢复原标记，不影响统计。');

// 界面只用一行选胜率显示。关闭时保留上一次和棋显示方式。
export const odds = choice('odds', '胜率显示', [['split', '和棋平分'], ['separate', '和棋单列'], ['off', '关闭']],
  '平分时双方各计一半和率。对局、棋谱、图表与导出同步。');
export function oddsMode(s: Settings) {
  return s['rates'] === false ? 'off' : s['splitDraw'] === false ? 'separate' : 'split';
}
export function oddsPatch(value: string): Settings {
  return value === 'off' ? { rates: false } : { rates: true, splitDraw: value === 'split' };
}

// 旧用时预设仍只改初评时限及节点数，不切换方法、求解目标或后台任务。
export const ratingTime: SettingDef[] = [
  choice('limit', '用时分配', [['step', '每步限时'], ['total', '总计限时'], ['work', '固定计算量']]),
  { ...integer('stepMs', '每步上限（毫秒）', 500, 50, 60_000), visibleWhen: s => s['limit'] === 'step' },
  { ...integer('totalSec', '总用时（秒）', 30, 1, 3600, '本批剩余时间由待分析步骤均分。暂停不计时。'),
    visibleWhen: s => s['limit'] === 'total' },
  { ...integer('proofNodes', '每步求解节点上限', 2_000_000, 1_000, 256_000_000,
    '初评的所有候选共享，先到时间或节点上限就停止。'), visibleWhen: s => s['goal'] !== 'off' },
];
export const hintTime: SettingDef = {
  ...integer('hintMs', '单次建议上限（毫秒）', 500, 50, 60_000,
    '分析按总用时分配时，建议单独限时。'),
  visibleWhen: s => s['limit'] === 'total',
};
export const budgetFields: SettingDef[] = [
  ...ratingTime,
  { ...integer('idleSec', '每步追加求解（秒）', 30, 1, 86_400, '与初评分别计时。提高上限后可继续求解。'),
    visibleWhen: s => s['goal'] !== 'off' },
  { ...integer('idleAISeconds', '每步追加复查（秒）', 5, 1, 120, '各轮共享时间，达到上限或估分稳定即停止。'),
    visibleWhen: canRecheck },
];

export const engineFields: Record<RatingMethod['engine'], SettingDef[]> = {
  mcts: [
    integer('iterations', '每个落点模拟上限', 32_768, 256, 8_000_000, '两组独立模拟会交叉核对。时间不足时，只采用各落点都算完的轮次。'),
  ],
  gnn: [
    choice('mode', '估算方式', [['puct', '引导搜索'], ['value', '直接预测']],
      '引导搜索复用直接预测，在同一棵树的半程和结束时复查。时间不足时采用所有落点都完成的轮次。'),
    { ...integer('visits', '每个落点访问上限', 32, 4, 16_384), visibleWhen: s => s['mode'] === 'puct' },
  ],
};

export const analysisFields: SettingDef[] = [
  automatic, solver, automation,
  ...budgetFields, ...Object.values(engineFields).flat(),
];

export const exploration: SettingDef = {
  key: 'exploration', type: 'float', label: '探索系数', default: 0, min: 0, max: 10,
  description: '设为 0 时按模型自动选择。调高后更常尝试访问较少的走法。直接预测不使用。',
};
export const methodFields: SettingDef[] = [
  exploration,
  choice('engine', '评估算法', ratingEngines.map(e => [e.id, e.name])),
  searchSetting('mcts'),
  { key: 'gnn', label: '模型', type: 'text', default: 'auto' },
];
export const displayFields: SettingDef[] = [
  flag('rates', '显示胜率', true), flag('splitDraw', '和棋平分', true),
  exact, visibility, board, boardCurrent, boardHover, banStyle, candidateStyle, bothMarks, showBlindSpots,
];

const all = [...methodFields, ...analysisFields, hintTime, ...displayFields];
export const ratingDefaults = withDefaults(all, {});
export const checkedRating = (input: Settings) => checkSettings(all, input);

export function savedRating(input: Settings) {
  const values = { ...input };
  // 旧版「关闭」同时关闭当前和悬停。新版「不常驻」只控制历史角标，两个开关各自保存。
  const previous = input['board'];
  if (previous === 'last' || previous === 'hover' || previous === 'off') {
    values['board'] = 'off';
    values['boardCurrent'] ??= previous === 'last';
    values['boardHover'] ??= previous === 'hover';
  }
  if (input['visibility'] === undefined) {
    values['visibility'] = input['history'] === false ? 'off' : input['live'] === true ? 'always' : 'end';
    if (input['prove'] === false) values['goal'] = 'off';
  }
  if (input['exactRates'] === undefined && input['preferProof'] === false) values['exactRates'] = false;
  if (input['bothMarks'] === undefined && input['markMode'] !== undefined) values['bothMarks'] = input['markMode'] === 'both';
  if (input['idleSec'] === 0) values['idleSec'] = ratingDefaults['idleSec']!;
  // 保留旧版确实已开启的全分支任务。仅手动、仅反推或仅所选步都不能扩大范围。
  if (input['autoDeepen'] === undefined) {
    const current = { ...ratingDefaults, ...values };
    const ai = canRecheck(current), proof = current['goal'] !== 'off';
    const oldGoal = input['idleGoal'];
    const sameTasks = (!ai || input['idleAI'] === true && Number(input['idleFactor'] ?? 8) >= 8) &&
      (!proof || input['idleProof'] !== false &&
      (!oldGoal || oldGoal === 'follow' || oldGoal === 'full' || oldGoal === current['goal']));
    if (input['continuous'] !== false && input['idle'] === 'branch' && sameTasks && (ai || proof))
      values['autoDeepen'] = input['idleWhen'] === 'end' ? 'end' : 'paused';
  }
  const checked = checkedRating(values);
  if (checked.ok) return checked;
  // 旧选项失效时只修正该项，不要因某个参数失效而重新显示评级或启动计算。
  const recovered = { ...checked.values };
  for (const key of ['auto', 'visibility', 'goal', 'board']) if (checked.errors[key]) recovered[key] = 'off';
  for (const key of ['rates', 'boardCurrent', 'boardHover']) if (checked.errors[key]) recovered[key] = false;
  return checkedRating(recovered);
}

export function ratingIssue(s: Settings, models: ModelSet) {
  const id = s['engine'];
  return id === 'gnn' ? modelIssue(s['gnn'], models, undefined, 'rating') : null;
}

export function ratingMethod(s: Settings, models: ModelSet): RatingMethod {
  if (s['engine'] === 'gnn') {
    const selected = resolveModel(models, s['gnn'], 'rating');
    const model = selected?.id ?? String(s['gnn']);
    const exploration = Number(s['exploration']) || modelExploration(selected?.heads);
    return { engine: 'gnn', model, exploration, symmetric: isSymmetricModel(model), visits: s['mode'] === 'value' ? 0 : Number(s['visits']) };
  }
  return {
    engine: 'mcts', strategy: searchPlan(models.profile, 'mcts', s['mcts'], true).strategy,
    iterations: Number(s['iterations']),
    weakIterations: Math.min(512, Math.floor(Number(s['iterations']) / 4)),
  };
}

export function ratingPolicy(s: Settings): RatingPolicy {
  return { distances: hasSteps(s), reversal: .10, tolerance: .06 };
}

export function ratingOptions(s: Settings, models: ModelSet): RatingOptions {
  return {
    method: ratingMethod(s, models), proofNodes: s['goal'] === 'off' ? 0 : Number(s['proofNodes']),
    goal: distanceGoal(s),
    share: s['goal'] !== 'off' && serialReview() ? (s['limit'] === 'work' ? 1 : .5) : 0,
    stepMs: s['limit'] === 'step' ? Number(s['stepMs']) : 0,
    totalMs: s['limit'] === 'total' ? Number(s['totalSec']) * 1000 : 0,
  };
}

export function timeLabel(s: Settings) {
  if (s['limit'] === 'work') return '固定计算量';
  return s['limit'] === 'total' ? '总计 ' + s['totalSec'] + ' 秒' : '每步 ' + s['stepMs'] + ' 毫秒';
}

// 详情中按正在输入的数值换算。摘要仍由已经应用的设置产生。
export function budgetPreview(key: string, s: Settings, count: number) {
  const n = Number(s[key]);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (key === 'stepMs' && count > 1)
    return '本分支 ' + count + ' 步若每步用满，计算约需 ' + formatElapsed(count * n) + '。';
  if (key === 'totalSec' && count > 1)
    return '本分支 ' + count + ' 步从头分析，首步分到约 ' + formatElapsed(n * 1000 / count) + '。';
  return '';
}
