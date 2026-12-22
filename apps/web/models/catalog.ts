import { BUILTIN_PRESETS, presetSettings, ruleById, type Seat, type Seats, type Settings } from '@uttt/core';

export type ModelHeads = 'value' | 'dual';

export interface Model {
  id: string;
  name: string;
  heads?: ModelHeads;
  verified: readonly string[];
  experimental: readonly string[];
}

declare const __UTTT_MODELS__: readonly Model[];
export const models = typeof __UTTT_MODELS__ === 'undefined' ? [] : __UTTT_MODELS__;

export interface ModelSet {
  available: { id: string; name: string; heads: ModelHeads; verified: boolean }[];
  unsupported: string[];
}

export function modelsFor(ruleId: string, settings: Settings, catalog = models): ModelSet {
  const result: ModelSet = { available: [], unsupported: [] };
  if (!catalog.length) return result;
  const rule = ruleById(ruleId);
  // 用规则引擎解析后的起点比较，自动连三和手动连三应有相同的支持范围。
  const start = JSON.stringify(rule.create(settings));
  const preset = BUILTIN_PRESETS.find(p => p.ruleId === ruleId &&
    JSON.stringify(rule.create(presetSettings(rule, p))) === start);
  for (const model of catalog) {
    const verified = !!preset && model.verified.includes(preset.id);
    if (verified || model.experimental.includes(ruleId)) {
      result.available.push({ id: model.id, name: model.name, heads: model.heads ?? 'dual', verified });
    } else result.unsupported.push(model.id);
  }
  result.available.sort((a, b) => +b.verified - +a.verified);
  return result;
}

export function selectSeatModel(settings: Settings, { available }: ModelSet, id = settings['model']): Settings {
  const model = available.find(m => m.id === id) ?? available[0];
  if (!model) return settings;
  return { ...settings, model: model.id, ...(model.heads === 'value' && { mode: 'puct' }) };
}

export function modelIssue(id: unknown, { available, unsupported }: ModelSet, mode?: unknown) {
  const model = available.find(m => m.id === id);
  if (model) return mode === 'policy' && model.heads === 'value' ? '纯价值模型不支持直接选点' : null;
  if (!available.length && !unsupported.length) return '此版本未安装神经网络模型';
  return unsupported.includes(String(id)) ? '所选模型不支持当前规则' : '此版本缺少所选模型';
}

export function seatIssue(seat: Seat, list: ModelSet) {
  return seat.kind === 'ai' && seat.aiId === 'gnn' ? modelIssue(seat.settings['model'], list, seat.settings['mode']) : null;
}

export function matchIssue(seats: Seats, list: ModelSet) {
  for (const player of [0, 1] as const) {
    const issue = seatIssue(seats[player], list);
    if (issue) return `${player ? '后手' : '先手'} · ${issue}，请调整棋手设置。`;
  }
  return null;
}
