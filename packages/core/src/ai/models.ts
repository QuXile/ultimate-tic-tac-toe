import { identifyPreset, presetSettings, type NamedPreset } from '../presets';
import { gameRule } from '../rules';
import type { Seat, Seats, Settings, WinRateBudget } from '../types';
import { supportsGraph } from './neural/graph';
import { strategyFamily, strategyIssue, searchProfile, type SearchProfile } from './strategy';

export type ModelHeads = 'value' | 'dual';

export interface ModelSupport {
  id: string;
  name: string;
  heads?: ModelHeads;
  unverified?: boolean;
  verified: readonly string[];
  experimental: readonly string[];
}

type ModelEntry = { id: string; name: string; heads: ModelHeads };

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
  const compatible = identifyPreset(start);
  for (const model of catalog) {
    const supported = !!compatible && model.verified.includes(compatible);
    const entry = { id: model.id, name: model.name, heads: model.heads ?? 'dual' };
    const experimental = model.experimental.includes(gameRule.meta.id) || compatible && model.experimental.includes(compatible);
    if (graph && (supported || experimental)) {
      result.available.push({ ...entry, verified: supported && !model.unverified });
    } else result.unsupported.push(entry);
  }
  result.available.sort((a, b) => +b.verified - +a.verified);
  return result;
}

export function modelIssue(id: unknown, { available, unsupported }: ModelSet, mode?: unknown) {
  const model = available.find(m => m.id === id);
  if (model) return mode === 'policy' && model.heads === 'value' ? '纯价值模型不支持直接选点' : null;
  if (!available.length && !unsupported.length) return '此版本未安装神经网络模型';
  return unsupported.some(m => m.id === id) ? '所选模型不支持当前规则' : '未找到所选模型';
}

export function seatIssue(seat: Seat, list: ModelSet) {
  if (seat.kind !== 'ai') return null;
  const { aiId, settings } = seat;
  if (aiId === 'gnn') return modelIssue(settings['model'], list, settings['mode']);
  return strategyFamily(aiId) ? strategyIssue(list.profile, aiId, settings['strategy']) : null;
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
