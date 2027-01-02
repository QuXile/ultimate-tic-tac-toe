import { resolveModel, searchPlan, type AiPurpose, type SettingValue } from '@uttt/core';
import { modelIssue, type ModelSet } from '../../../models/catalog';

// 算法能否直接选用和当前指定的模型是否可用是两件事。
export function choiceIssue(id: string, models: ModelSet, remote = false) {
  if (id === 'minimax') return searchPlan(models.profile, id).issue;
  if (id !== 'gnn') return null;
  if (!models.supportsGraph) return '神经网络无法表示当前规则';
  return models.available.length ? null : remote ? '房间没有适用的模型' : '当前规则没有适用的模型';
}

// 试用、失配或缺失时留在原算法，等用户明确选择。
export function initialChoice(list: ModelSet, previous: SettingValue | undefined, purpose: AiPurpose) {
  const id = previous || 'auto';
  const model = resolveModel(list, id, purpose);
  if (!model?.verified) return '';
  return id === 'auto' ? id : model.id;
}

interface Summary {
  name: string;
  detail: string;
  issue?: string | null;
  warning?: boolean;
}

export function choiceSummary(list: ModelSet, id: string, purpose: AiPurpose): Summary {
  if (!id) return !list.available.length ? { name: '暂无可用模型', detail: '查看适用规则' }
    : { name: '请选择模型', detail: resolveModel(list, 'auto', purpose) ? '也可自动匹配' : '需手动指定' };
  const model = resolveModel(list, id, purpose);
  return {
    name: model?.name ?? (id === 'auto' ? '暂无匹配模型' : list.unsupported.find(m => m.id === id)?.name ?? id),
    issue: modelIssue(id, list, undefined, purpose), warning: !model?.verified,
    detail: model ? (model.heads === 'value' ? '纯价值' : '双头') + (model.verified ? ' · 已验证' : ' · 试用') : '请重新选择或导入模型',
  };
}
