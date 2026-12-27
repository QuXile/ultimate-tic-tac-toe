import { AI_LEVELS, availableModels, levelSettings, type ModelSet, type ModelSupport, type Settings } from '@uttt/core';

export { matchIssue, modelIssue, aiPresetFor, seatIssue, type ModelHeads, type ModelSet } from '@uttt/core';

export interface Model extends ModelSupport {
  symmetric?: boolean;
  network?: { arch: string; encoding: string; width: number; depth: number };
  sha256?: string;
  asset?: string;
  local?: boolean;
  bytes?: number;
  parameters?: number;
  description?: string;
  training?: string;
  architecture?: string;
  calibration?: string;
  validation?: string;
  author?: string;
  version?: string;
}

declare const __UTTT_MODELS__: readonly Model[];
export const models = typeof __UTTT_MODELS__ === 'undefined' ? [] : __UTTT_MODELS__;

export function isSymmetricModel(id: string) {
  return models.some(m => m.id === id && m.symmetric);
}

export function modelsFor(settings: Settings, catalog = models) {
  return availableModels(settings, catalog);
}

export function modelEntry(list: ModelSet, id: unknown) {
  return list.available.find(m => m.id === id) ?? list.unsupported.find(m => m.id === id);
}

export function preferredModel({ available }: ModelSet) {
  const first = available[0];
  return available.find(m => m.verified === first?.verified && m.heads === 'dual') ?? first;
}

export function selectSeatModel(settings: Settings, list: ModelSet, id = settings['model']): Settings {
  const model = id ? list.available.find(m => m.id === id) : preferredModel(list);
  if (!model) return id ? { ...settings, model: id } : settings;
  const before = modelEntry(list, settings['model'])?.heads ?? 'dual';
  if (before !== model.heads) {
    const grade = AI_LEVELS.find(level =>
      Object.entries(levelSettings(level, list.profile, before)).every(([key, value]) => settings[key] === value));
    if (grade) settings = { ...settings, ...levelSettings(grade, list.profile, model.heads) };
  }
  return { ...settings, model: model.id, ...(model.heads === 'value' && { mode: 'puct' }) };
}
