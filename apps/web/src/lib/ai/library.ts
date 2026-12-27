import {
  BUILTIN_PRESETS, gameRule, presetSettings, resolveStrategy, searchProfile, STRATEGIES, STRATEGY_IDS, strategyIssue, strategyStatus,
  type SettingValue, type Strategy, type StrategyFamily, type StrategyStatus,
} from '@uttt/core';
import { modelEntry, modelIssue, preferredModel, type Model, type ModelSet } from '../../../models/catalog';

export type LibraryKind = StrategyFamily | 'gnn';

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

export function initialChoice(kind: LibraryKind, list: ModelSet, previous: SettingValue | undefined) {
  if (kind === 'gnn') {
    const model = previous ? list.available.find(m => m.id === previous) : preferredModel(list);
    return model?.verified ? model.id : undefined;
  }
  const key = resolveStrategy(list.profile, kind, previous);
  return key && strategyStatus(list.profile, kind, key) === 'verified' ? String(previous ?? 'auto') : undefined;
}

interface Summary {
  name: string;
  detail: string;
  issue?: string | null;
  warning?: boolean;
}

export function choiceSummary(kind: LibraryKind, list: ModelSet, id: string): Summary {
  const { available, profile } = list;
  if (kind === 'gnn') {
    if (!id) return !available.length ? { name: '暂无可用模型', detail: '查看适用规则或导入本地模型' }
      : { name: '请选择模型', detail: available.some(m => m.verified) ? '上次选择的模型不可用' : '当前只有试用模型' };
    const model = available.find(m => m.id === id);
    const status = !model ? '未找到模型' : model.verified ? '已验证' : '试用';
    const issue = modelIssue(id, list);
    return {
      name: modelEntry(list, id)?.name ?? id, issue, warning: !model?.verified,
      detail: issue ? '请重新选择或导入模型' : (model?.heads === 'value' ? '纯价值' : '双头') + ' · ' + status,
    };
  }
  if (!id) return { name: '请选择策略', detail: resolveStrategy(profile, kind) ? '上次选择的策略不适用' : '当前只有试用策略' };
  const key = resolveStrategy(profile, kind, id);
  const selected = key ?? STRATEGY_IDS.find(value => value === id);
  const untested = !!key && strategyStatus(profile, kind, key) === 'untested';
  return {
    name: selected ? STRATEGIES[selected][1] : '无匹配策略', issue: strategyIssue(profile, kind, id),
    detail: (id === 'auto' ? '自动匹配' : '手动选择') + ' · ' + (!key ? '不可用' : untested ? '试用' : key === 'classic' ? '通用' : '已验证'),
    warning: !key || untested,
  };
}

export function presetName(id: string) {
  return BUILTIN_PRESETS.find(p => p.id === id)?.name ?? (id === gameRule.meta.id ? '图接口可表示的规则' : id);
}

export function modelEntries(catalog: readonly Model[], list: ModelSet, remote: boolean): Entry[] {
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
        ['适用规则', item.verified.map(presetName).join('、') || '仅试用'],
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

function verifiedPresets() {
  return BUILTIN_PRESETS.map(p => ({ name: p.name, ...searchProfile(gameRule.create(presetSettings(p))) }))
    .filter(p => p.verified);
}

let verified: ReturnType<typeof verifiedPresets>;

export function strategyEntries(family: StrategyFamily, { profile }: ModelSet): Entry[] {
  verified ??= verifiedPresets();
  const auto = resolveStrategy(profile, family);
  const match = STRATEGIES[profile.strategy][1];
  const classic = family === 'mcts';
  const fallback = classic ? '没有已验证的专用策略时，使用经典 MCTS。' : '没有已验证的评估函数时，需要手动选用可试用的策略。';
  const automatic: Entry = {
    id: 'auto', name: '自动匹配', type: auto ? STRATEGIES[auto][1] : '无匹配',
    status: auto ? 'verified' : 'incompatible', badge: auto ? '推荐' : '不可用',
    description: '换规则后自动重新匹配。改预设名称或首步范围不影响选择。' + fallback,
    note: auto ? undefined : '当前规则未验证，可选择「' + match + '」试用。',
    facts: [
      ['本局策略', auto ? STRATEGIES[auto][1] : '暂无匹配'], ['决策方式', auto ? STRATEGIES[auto][2] : undefined],
      ['匹配依据', '根据棋盘、落子限制、指引、归属、计分和胜负条件判断。'],
      ['手动选择', '固定使用所选策略。换规则后若不兼容，需要重新选择。'],
    ],
  };
  return [automatic, ...STRATEGY_IDS.map((id: Strategy): Entry => {
    const status = strategyStatus(profile, family, id);
    const universal = id === 'classic';
    return {
      id, name: STRATEGIES[id][1], type: universal ? '通用模拟' : '专用策略', status,
      badge: status === 'verified' ? '适用' : status === 'untested' ? '未验证' : universal ? '算法不符' : '规则不符',
      description: STRATEGIES[id][2],
      note: status === 'untested' ? '可以运行，当前规则下的棋力与估计准确性尚未验证。'
        : status === 'verified' ? undefined : universal ? '经典模拟不提供 Minimax 所需的局面评估函数。'
        : '与当前规则不兼容。当前玩法对应「' + match + '」。',
      facts: [
        ['适用算法', universal ? 'MCTS' : 'MCTS、Minimax、混合决策'],
        [universal ? '适用规则' : '已验证预设', universal ? '所有合法规则' : verified.filter(p => p.strategy === id).map(p => p.name).join('、') || '暂无'],
        ['搜索方式', universal ? '搜索树比较各个落点，模拟阶段均匀随机落子，胜负与和棋分别统计。'
          : classic ? '根据规则调整选点和模拟偏好，以实际终局结果估计走法。'
          : family === 'dual' ? 'MCTS 与 Minimax 使用同一套规则策略，分别模拟对局和向前搜索。'
          : '评估尚未结束的局面，引导走法排序。终局仍按本局规则裁决。'],
        ['切换规则', '手动选择后保持固定。' + (universal ? '' : '不兼容时会提示重选。')],
      ],
    };
  })];
}
