import {
  aiRuleId, BUILTIN_PRESETS, gameRule, presetById, STRATEGIES, strategyStatus, calibrationOf,
  type AiPurpose, type StrategyFamily, type StrategyStatus,
} from '@uttt/core';
import type { Model, ModelSet } from '../../../models/catalog';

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
  archiveReason?: string;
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
      archiveReason: item.archiveReason,
      type: (item.local ? '本地 · ' : '') + (value ? '纯价值' : '双头'),
      status: !support ? 'incompatible' : support.verified ? 'verified' : 'untested',
      badge: localOnly ? '仅本机' : !support ? '规则不符' : support.verified ? '已验证' : '可试用',
      description: item.description || '',
      note: localOnly ? '联机棋手由服务器计算。本地模型仅供私人对战和本机评估使用。'
        : support && !support.verified ? '当前规则下的棋力和预测准确性未经验证。' : undefined,
      facts: [
        ['当前用途', !support ? undefined : purpose === 'seat' ? (value ? '引导搜索' : '直接选点或引导搜索')
          : purpose === 'rating' ? '估算候选落点，用于建议、胜率和评级。预测不能证明胜负。'
          : '直接预测或逐手对弈。预测不计作终局样本。'],
        [item.local ? '自行声明' : '适用规则', item.verified.map(presetName).join('、') || '仅试用'],
        ['试用规则', item.experimental.map(presetName).join('、')],
        ['模型输出', value ? '胜和负' : '胜和负与落子策略'],
        ['来源', [item.local ? '本地导入' : '随游戏提供', item.author, item.version].filter(Boolean).join(' · ')],
        ['网络结构', item.architecture],
        ['参数量', item.parameters?.toLocaleString('zh-CN')],
        ['训练数据', item.training], ['概率校准', item.calibration], ['评测结果', item.validation],
        ['模型文件', 'ONNX · 图接口 v1' + (item.bytes ? ' · ' + (item.bytes / 1024).toFixed(1) + ' KiB' : '')],
        ['模型标识', item.id],
        ['推荐替代', item.replacement && [...list.available, ...list.unsupported].find(m => m.id === item.replacement)?.name],
      ],
    };
  });
}

const usage = {
  seat: '比较合法走法并落子，不使用概率校准。',
  rating: '建议、胜率和评级共用估算。精确求解独立运行。',
  fairness: '只比较合法首步。快速模拟统计搜索终局，逐手对弈统计换边实战，均不校准。',
  heatmap: '逐格比较全部首步，忽略首步限制，不使用概率校准。',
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
      status, badge: !compatible ? '规则不符' : universal ? '可用' : status === 'verified' ? '已验证' : '可试用',
      description: s.description,
      note: !compatible ? '当前规则的计分、归属或胜负条件与这套策略不符。'
        : status === 'untested' ? '当前规则下的棋力和预测准确性未经验证。'
        : universal ? '没有匹配的已验证专用策略时自动使用。' : undefined,
      facts: [
        ['当前用途', compatible ? usage[purpose] : undefined],
        [universal ? '适用规则' : '对弈验证', universal ? '所有合法规则' : s.verified.map(presetName).join('、') || '暂无'],
        ['本局执行', compatible ? kernels[universal ? 'general' : profile.kernel] : undefined],
        ['搜索方式', !simulation ? '逐层加深，通过 α–β 剪枝和置换表减少重复搜索。'
          : universal ? undefined : '先检查直接胜负，再比较各候选的模拟结果。'],
        ['局面校准', simulation && compatible ? (calibration ? '仅在局面分析且模拟量适用时生效' : '保留原始模拟比例') : undefined],
        ['预测验证', s.calibration ? prediction[s.calibration] : undefined],
        ['切换规则', '自动匹配随规则更新，手动指定保持不变。只改首步不影响匹配。'],
      ],
    };
  });
}
