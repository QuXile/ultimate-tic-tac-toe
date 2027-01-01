import { aiRuleId, presetSettings, type NamedPreset } from '../presets';
import { gameRule } from '../rules';
import type { Seat, Seats, Settings, WinRateBudget } from '../types';
import { supportsGraph } from './neural/graph';
import { resourcesFor, resolveStrategy, strategyIssue, searchProfile, type AiPurpose, type SearchProfile } from './strategy';

export type ModelHeads = keyof typeof import('../../training/graph.json').heads;

export interface ModelSupport {
  id: string;
  name: string;
  heads?: ModelHeads;
  unverified?: boolean;
  archived?: boolean;
  verified: readonly string[];
  experimental: readonly string[];
}

type ModelEntry = Pick<ModelSupport, 'id' | 'name' | 'archived'> & { heads: ModelHeads };

export interface ModelSet {
  profile: SearchProfile;
  available: (ModelEntry & { verified: boolean })[];
  unsupported: ModelEntry[];
}

export function supportsModelPreset(preset: NamedPreset) {
  return supportsGraph(gameRule.create(presetSettings(preset)));
}

export function availableModels(settings: Settings, catalog: readonly ModelSupport[]): ModelSet {
  const start = gameRule.create(settings);
  const profile = searchProfile(start);
  const result: ModelSet = { profile, available: [], unsupported: [] };
  if (!catalog.length) return result;
  const graph = supportsGraph(start);
  const compatible = profile.preset;
  for (const model of catalog) {
    const supported = !!compatible && model.verified.some(id => aiRuleId(id) === compatible);
    const entry = { id: model.id, name: model.name, heads: model.heads ?? 'dual', archived: model.archived };
    const experimental = start.goals.ownership !== 'lead' && model.experimental.includes(gameRule.meta.id) ||
      compatible && model.experimental.some(id => aiRuleId(id) === compatible);
    if (graph && (supported || experimental)) {
      result.available.push({ ...entry, verified: supported && !model.unverified });
    } else result.unsupported.push(entry);
  }
  result.available.sort((a, b) => +b.verified - +a.verified);
  return result;
}

// 归档只影响发现和推荐，不改变验证结论，也不替换存档中指定的模型。
export function resolveModel({ available }: ModelSet, id: unknown = 'auto', purpose: AiPurpose = 'seat') {
  if (id !== 'auto') return available.find(m => m.id === id);
  const eligible = (m: ModelSet['available'][number]) => m.verified && !m.archived;
  const preferred = purpose === 'seat' && available.find(m => eligible(m) && m.heads === 'dual');
  return preferred || available.find(eligible);
}

export function modelIssue(id: unknown, list: ModelSet, mode?: unknown, purpose: AiPurpose = 'seat') {
  const { available, unsupported } = list;
  const model = resolveModel(list, id, purpose);
  if (model) return mode === 'policy' && model.heads === 'value' ? '纯价值模型不支持直接选点' : null;
  if (!available.length && !unsupported.length) return '此版本未安装神经网络模型';
  if (id === 'auto') return available.length ? '暂无自动匹配的模型，可在模型库手动选择' : '当前规则没有适用模型';
  return unsupported.some(m => m.id === id) ? '所选模型不支持当前规则' : '未找到所选模型';
}

export function seatIssue(seat: Seat, list: ModelSet) {
  if (seat.kind !== 'ai') return null;
  const { aiId, settings } = seat;
  for (const { kind, key } of resourcesFor(aiId)) {
    const issue = kind === 'gnn' ? modelIssue(settings[key], list, settings['mode']) : strategyIssue(list.profile, kind, settings[key]);
    if (issue) return aiId === 'dual' ? (kind === 'mcts' ? 'MCTS · ' : 'Minimax · ') + issue : issue;
  }
  return null;
}

export function resolveEvaluation(budget: WinRateBudget, list: ModelSet, purpose: 'fairness' | 'heatmap'): WinRateBudget {
  const { neural, strategy } = budget;
  if (neural) {
    const model = resolveModel(list, neural.model, purpose);
    return model ? { ...budget, neural: { ...neural, model: model.id } } : budget;
  }
  const item = resolveStrategy(list.profile, 'mcts', strategy, purpose);
  return item ? { ...budget, strategy: item.id } : budget;
}

export function evaluationIssue({ neural, strategy }: WinRateBudget, list: ModelSet) {
  return neural ? modelIssue(neural.model, list) : strategyIssue(list.profile, 'mcts', strategy);
}

export function matchIssue(seats: Seats, list: ModelSet) {
  for (const player of [0, 1] as const) {
    const issue = seatIssue(seats[player], list);
    if (issue) return { player, message: `${player ? '后手' : '先手'} · ${issue}。` };
  }
  return null;
}
