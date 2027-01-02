import { aiRuleId, BUILTIN_PRESETS, gameRule, presetById, type AiPurpose } from '@uttt/core';
import type { Model, ModelSet } from '../../../models/catalog';

export interface Entry {
  id: string;
  name: string;
  type: string;
  status: 'verified' | 'untested' | 'incompatible';
  badge: string;
  note?: string;
  description: string;
  facts: [string, string | undefined][];
  local?: boolean;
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
      badge: localOnly ? '仅本机' : !support ? '规则不符' : support.verified ? '已验证' : '可试用',
      description: item.description || '',
      note: localOnly ? '联机棋手只能使用房间模型。'
        : support && !support.verified ? '当前规则下的棋力和预测准确性未经验证。' : undefined,
      facts: [
        ['当前用途', !support ? undefined : purpose === 'seat' ? (value ? '引导搜索' : '直接选点或引导搜索')
          : purpose === 'rating' ? '分析、建议和公平性调整'
          : '直接预测或逐手对弈'],
        [item.local ? '自行声明' : '适用规则', item.verified.map(presetName).join('、') || '仅试用'],
        ['试用规则', item.experimental.map(presetName).join('、')],
        ['模型输出', value ? '胜和负' : '胜和负与落子策略'],
        ['来源', [item.local ? '本地导入' : '随游戏提供', item.author, item.version].filter(Boolean).join(' · ')],
        ['网络结构', item.architecture],
        ['参数量', item.parameters?.toLocaleString('zh-CN')],
        ['训练数据', item.training], ['概率校准', item.calibration], ['评测结果', item.validation],
        ['模型文件', 'ONNX · 图接口 v1' + (item.bytes ? ' · ' + (item.bytes / 1024).toFixed(1) + ' KiB' : '')],
        ['模型标识', item.id],
      ],
    };
  });
}
