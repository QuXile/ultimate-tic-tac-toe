import {
  aiRuleId, BUILTIN_PRESETS, gameRule, presetById, resolveModel, resolveStrategy, STRATEGIES, strategyIssue, strategyStatus, calibrationOf,
  type AiPurpose, type Resource, type SettingValue, type StrategyFamily, type StrategyStatus,
} from '@uttt/core';
import { modelIssue, type Model, type ModelSet } from '../../../models/catalog';

export type LibraryKind = Resource['kind'];

export interface Entry {
  id: string;
  name: string;
  type: string;
  status: StrategyStatus;
  badge: string;
  note?: string;
  description: string;
  facts: [string, string | undefined][];
  local?: boolean;
}

export function recommended(kind: LibraryKind, list: ModelSet, purpose: AiPurpose) {
  return kind === 'gnn' ? resolveModel(list, 'auto', purpose) : resolveStrategy(list.profile, kind, 'auto', purpose);
}

// 只有可自动采用的项能随算法一起切换。试用、失配或缺失时留在原算法，等用户明确选择。
export function initialChoice(kind: LibraryKind, list: ModelSet, previous: SettingValue | undefined, purpose: AiPurpose) {
  if (!previous || previous === 'auto') return recommended(kind, list, purpose) ? 'auto' : '';
  if (kind === 'gnn') {
    const model = resolveModel(list, previous, purpose);
    return model?.verified ? model.id : '';
  }
  const item = resolveStrategy(list.profile, kind, previous, purpose);
  return item && strategyStatus(list.profile, item) === 'verified' ? item.id : '';
}

interface Summary {
  name: string;
  detail: string;
  issue?: string | null;
  warning?: boolean;
}

export function choiceSummary(kind: LibraryKind, list: ModelSet, id: string, purpose: AiPurpose): Summary {
  const { available, profile } = list;
  const auto = id === 'auto';
  if (kind === 'gnn') {
    if (!id) return !available.length ? { name: '暂无可用模型', detail: '查看适用规则或导入本地模型' }
      : { name: '请选择模型', detail: available.some(m => m.verified) ? '请重新选择或开启自动匹配' : '请在模型库确认试用' };
    const model = resolveModel(list, id, purpose);
    const issue = modelIssue(id, list, undefined, purpose);
    return {
      name: model?.name ?? (auto ? '暂无匹配模型' : list.unsupported.find(m => m.id === id)?.name ?? id),
      issue, warning: !model?.verified,
      detail: model ? (model.heads === 'value' ? '纯价值' : '双头') + (model.verified ? ' · 已验证' : ' · 试用') : '请重新选择或导入模型',
    };
  }
  if (!id) return { name: '请选择策略', detail: recommended(kind, list, purpose) ? '请重新选择或开启自动匹配' : '请在策略库确认试用' };
  const item = resolveStrategy(profile, kind, id, purpose);
  const trial = item && strategyStatus(profile, item) === 'untested';
  return {
    name: item?.name ?? STRATEGIES[kind].find(s => s.id === id)?.name ?? '暂无匹配策略',
    issue: strategyIssue(profile, kind, id), warning: !item || trial,
    detail: !item ? '不可用' : !item.kind ? '通用模拟' : trial ? '试用 · 棋力未验证'
      : purpose === 'rating' ? calibrationOf(profile.preset, item) ? '支持概率校准' : '使用原始模拟比例'
      : purpose === 'seat' ? '对弈已验证' : '原始对局统计',
  };
}

export function presetName(id: string) {
  if (id === gameRule.meta.id) return '图接口可表示的规则';
  const names = BUILTIN_PRESETS.filter(p => aiRuleId(p.id) === aiRuleId(id)).map(p => p.name);
  return names.length ? names.join('、') : presetById(id)?.name ?? id;
}

export function modelEntries(catalog: readonly Model[], list: ModelSet, remote: boolean, purpose: AiPurpose): Entry[] {
  return catalog.map(item => {
    const localOnly = remote && item.local;
    const support = !localOnly && list.available.find(m => m.id === item.id);
    const value = item.heads === 'value';
    return {
      id: item.id, name: item.name, local: item.local,
      type: (item.local ? '本地 · ' : '') + (value ? '纯价值' : '双头'),
      status: !support ? 'incompatible' : support.verified ? 'verified' : 'untested',
      badge: localOnly ? '仅本机' : !support ? '规则不符' : support.verified ? '已验证' : '试用',
      description: item.description || (value ? '预测胜、和、负。用于落子时需要引导搜索。' : '预测胜、和、负及走法偏好，可直接选点或引导搜索。'),
      note: localOnly ? '联机棋手由服务器计算。本地模型可用于私人对战、着法分析和其他本机评估。'
        : !support ? '不支持当前规则。可查看模型资料，无法用于本局。'
        : !support.verified ? '该模型尚未验证当前规则下的棋力与预测准确性。' : undefined,
      facts: [
        ['当前用途', purpose === 'seat' ? (value ? '用价值预测引导搜索。' : '可直接选点或引导搜索。')
          : purpose === 'rating' ? '比较候选落点，用于建议、胜率与评级。模型预测本身不能证明胜负。'
          : '可直接预测或引导逐手对弈。单次预测不计作终局样本。'],
        [item.local ? '自行声明' : '适用规则', item.verified.map(presetName).join('、') || '仅试用'],
        ['试用规则', item.experimental.map(presetName).join('、')],
        ['模型输出', value ? '纯价值 · 胜和负' : '双头 · 胜和负与落子策略'],
        ['来源', [item.local ? '本地导入' : '随游戏提供', item.author, item.version].filter(Boolean).join(' · ')],
        ['网络结构', item.architecture],
        ['参数量', item.parameters?.toLocaleString('zh-CN') ?? '清单未提供'],
        ['训练数据', item.training], ['概率校准', item.calibration], ['评测结果', item.validation],
        ['模型文件', 'ONNX · 图接口 v1' + (item.bytes ? ' · ' + (item.bytes / 1024).toFixed(1) + ' KiB' : '')],
        ['模型标识', item.id],
      ],
    };
  });
}

const usage = {
  seat: '比较合法走法，选择实际落点。棋手不使用局面分析的概率校准。',
  rating: '落子建议、胜率和评级共用所有候选的估算。精确证明独立搜索，不依赖这里的选择。',
  fairness: '只比较允许的首步。快速模拟统计搜索中的终局，逐手对弈统计换边实战。两者都不使用概率校准。',
  heatmap: '逐格比较全部首步，不受当前首步限制影响。统计结果取决于对弈方法和强度，不使用概率校准。',
};

const prediction = {
  standard: '标准规则 · 验证分区 1,503 局。每个局面模拟 10 万次，校准后对数损失为 0.6946。',
  scoring: '宫内连线 · 验证分区 3,760 局。每个局面模拟 10 万次，校准后对数损失由 0.5549 降至 0.5314。',
};

const kernels = { standard: '标准 3 × 3 专用搜索', scoring: '宫内 3 × 3 专用搜索', general: '通用棋盘搜索' };

export function strategyEntries(family: StrategyFamily, { profile }: ModelSet, purpose: AiPurpose): Entry[] {
  const simulation = family === 'mcts';
  return STRATEGIES[family].map((s): Entry => {
    const status = strategyStatus(profile, s);
    const universal = !s.kind, compatible = status !== 'incompatible';
    const calibration = calibrationOf(profile.preset, s);
    return {
      id: s.id, name: s.name, type: universal ? '通用模拟' : simulation ? '模拟策略' : '评估函数',
      status, badge: !compatible ? '规则不符' : universal ? '通用' : status === 'verified' ? '已验证' : '试用',
      description: s.description,
      note: !compatible ? '当前规则的计分、归属或胜负条件与这套策略不符。'
        : status === 'untested' ? '可以运行，但未验证当前规则下的棋力和预测准确性。'
        : universal ? '适用于所有合法规则。未匹配到已验证的专用策略时自动使用。' : undefined,
      facts: [
        ['适用算法', simulation ? 'MCTS' : 'Minimax'],
        ['当前用途', usage[purpose]],
        [universal ? '适用规则' : '对弈验证', universal ? '所有合法规则' : s.verified.map(presetName).join('、') || '暂无'],
        ['本局执行', compatible ? kernels[universal ? 'general' : profile.kernel] : '不兼容'],
        ['搜索方式', !simulation ? '逐层加深，优先检查有希望的应手。用 α–β 剪枝和置换表减少重复搜索。'
          : universal ? '不使用专用攻防筛选和分差奖励。' : '先检查直接胜负，再比较各候选的模拟结果。'],
        ['局面校准', simulation && compatible ? (calibration ? '支持 · 仅在局面分析且模拟量适用时生效' : '本局不适用，保留原始比例') : undefined],
        ['预测验证', s.calibration ? prediction[s.calibration] : simulation ? '暂无独立的校准验证结果' : undefined],
        ['切换规则', '自动匹配随规则更新，手动指定保持不变。只改首步不影响匹配。'],
      ],
    };
  });
}
