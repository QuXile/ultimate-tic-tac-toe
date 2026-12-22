import {
  AI_LEVELS, BUILTIN_PRESETS, formatCount, formatPercent1, withDefaults,
  type NamedPreset, type SettingDef, type Settings,
} from '@uttt/core';
import type { EvaluationTarget } from './params.svelte';
import { settingsEqual } from './settings/format';
import { readValues, record } from './storage';

const reserved = new Set(BUILTIN_PRESETS.map(p => p.id));

export function readPresets(raw: unknown): NamedPreset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NamedPreset[] = [];
  for (const entry of raw) {
    const { id, name, settings } = record(entry);
    if (typeof id !== 'string' || !id || seen.has(id) || reserved.has(id) || id.startsWith('builtin:')) continue;
    if (typeof name !== 'string' || !name.trim()) continue;
    seen.add(id);
    out.push({ id, name: name.trim(), settings: readValues(settings) });
  }
  return out;
}

export function currentPreset(presets: readonly NamedPreset[], draft: Settings) {
  return presets.find(preset => settingsEqual(preset.settings, draft));
}

export function activeSettings(defs: readonly SettingDef[], settings: Settings): Settings {
  return Object.fromEntries(defs
    .filter(def => def.type !== 'text' && !['noteInfo', 'showSpecWinRate'].includes(def.key) && def.visibleWhen?.(settings) !== false)
    .map(def => [def.key, settings[def.key] ?? def.default]));
}

export function aiPresets(defs: readonly SettingDef[], defaults: Settings): NamedPreset[] {
  const presets: NamedPreset[] = AI_LEVELS.map(({ label, ms }) => ({
    id: 'builtin:' + ms, name: label, settings: activeSettings(defs, { ...defaults, timeLimitMs: ms }),
  }));
  if ('model' in defaults) presets.unshift({
    id: 'builtin:policy', name: '直接选点', settings: activeSettings(defs, { ...defaults, mode: 'policy' }),
  });
  return presets;
}

export function describeAi(settings: Settings): string {
  const values = [];
  if ('mode' in settings) values.push(settings['mode'] === 'policy' ? '直接选点' : '引导搜索');
  if ('visits' in settings) values.push(`访问 ${formatCount(Number(settings['visits']))} 次`);
  if ('timeLimitMs' in settings) values.push(`限时 ${Number(settings['timeLimitMs']) / 1000} 秒`);
  if ('iterations' in settings) values.push(`模拟 ${formatCount(Number(settings['iterations']))} 次`);
  if ('depth' in settings) values.push(`深度 ${settings['depth']} 层`);
  if ('exploration' in settings) values.push(`探索 ${settings['exploration']}`);
  if ('temperature' in settings) values.push(`温度 ${settings['temperature']}`);
  return values.join(' · ');
}

export function evaluationPresets(defs: readonly SettingDef[], target: EvaluationTarget, neural: boolean) {
  function preset(name: string, values: Settings): NamedPreset {
    const settings = activeSettings(defs, withDefaults(defs, values));
    return { id: 'builtin:' + name, name, settings };
  }
  if (target !== 'rates') {
    const search = target + 'Search', method = target + 'Method';
    return neural ? [
      preset('直接预测', { [search]: 'value' }),
      preset('换边验证', { [search]: 'verify' }),
      preset('深入验证', { [search]: 'verify', [target + 'Visits']: 64 }),
    ] : [
      preset('快速模拟', {}),
      preset('逐手对弈', { [method]: 'duel' }),
      preset('深入对弈', { [method]: 'duel', [target + 'MovePlayouts']: 2000 }),
    ];
  }
  if (neural) return [
    preset('直接预测', { winRateSearch: 'value' }),
    preset('快速搜索', { winRateSearch: 'puct', winRateVisits: 32, puctTimeLimitMs: 120 }),
    preset('常规搜索', { winRateSearch: 'puct' }),
    preset('深入搜索', { winRateSearch: 'puct', winRateVisits: 512, puctTimeLimitMs: 1500 }),
  ];
  return [
    preset('轻量', { winRateTimeLimitMs: 120, winRatePlayouts: 2048 }),
    preset('常规', {}),
    preset('精细', { winRateTimeLimitMs: 1500, winRatePlayouts: 50_000 }),
    preset('逐手对弈', { winRateMethod: 'duel' }),
  ];
}

export function describeEvaluation(settings: Settings): string {
  const values = [];
  for (const prefix of ['fairness', 'heatmap']) {
    const method = settings[prefix + 'Method'] ?? settings[prefix + 'Search'];
    const goal = settings[prefix + 'Tolerance'];
    const note = goal === 0 ? ' · 持续评估' : goal ? ' · 目标 ±' + formatPercent1(Number(goal)) : '';
    if (method === 'quick') return `每批模拟 ${formatCount(Number(settings[prefix + 'Playouts']))} 次` + note;
    if (method === 'duel') return `每步最多模拟 ${formatCount(Number(settings[prefix + 'MovePlayouts']))} 次` + note;
    if (method === 'value') return prefix === 'heatmap' ? '逐格直接预测' : '直接预测开局';
    if (method === 'verify') return `换边对弈 · 每步访问 ${settings[prefix + 'Visits']} 次 · 探索 ${settings[prefix + 'Exploration']}` + note;
  }
  switch (settings['winRateSearch'] ?? settings['winRateMethod']) {
    case 'value': return '直接预测当前局面';
    case 'puct':
      values.push('引导搜索', `探索 ${settings['winRateExploration']}`);
      if ('winRateVisits' in settings) values.push(`访问 ${settings['winRateVisits']} 次`);
      break;
    case 'duel': return `每步最多模拟 ${formatCount(Number(settings['winRateMovePlayouts']))} 次 · 共 ${2 * Number(settings['winRatePairs'])} 局`;
    default: values.push('快速模拟');
  }
  const time = settings['winRateTimeLimitMs'] ?? settings['puctTimeLimitMs'];
  if (time) values.push(`限时 ${Number(time) / 1000} 秒`);
  if ('winRatePlayouts' in settings) values.push(`上限 ${formatCount(Number(settings['winRatePlayouts']))} 次`);
  return values.join(' · ');
}
