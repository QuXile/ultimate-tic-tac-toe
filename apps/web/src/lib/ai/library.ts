import {
  resolveModel, resolveStrategy, specializedStrategy, STRATEGIES, strategyIssue, strategyStatus, calibrationOf,
  type AiPurpose, type Resource, type SettingValue,
} from '@uttt/core';
import { modelIssue, type ModelSet } from '../../../models/catalog';

export type LibraryKind = Resource['kind'];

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
    if (!id) return !available.length ? { name: '暂无可用模型', detail: '查看适用规则' }
      : { name: '请选择模型', detail: recommended(kind, list, purpose) ? '也可自动匹配' : '需手动指定' };
    const model = resolveModel(list, id, purpose);
    const issue = modelIssue(id, list, undefined, purpose);
    return {
      name: model?.name ?? (auto ? '暂无匹配模型' : list.unsupported.find(m => m.id === id)?.name ?? id),
      issue, warning: !model?.verified,
      detail: model ? (model.heads === 'value' ? '纯价值' : '双头') + (model.archived ? ' · 已归档' : model.verified ? ' · 已验证' : ' · 试用') : '请重新选择或导入模型',
    };
  }
  if (!id) {
    if (recommended(kind, list, purpose)) return { name: '请选择策略', detail: '也可自动匹配' };
    return specializedStrategy(profile, kind) ? { name: '请选择策略', detail: '需确认试用' }
      : { name: '暂无可用策略', detail: '查看适用规则' };
  }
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
