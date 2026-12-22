import {
  AI_LEVELS, BUILTIN_PRESETS, RATE_SETTINGS, appSettingDefaults, formatCount,
  type NamedPreset, type SettingDef, type Settings,
} from '@uttt/core';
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
    .filter(def => def.key !== 'noteInfo' && def.key !== 'showSpecWinRate' && def.visibleWhen?.(settings) !== false)
    .map(def => [def.key, settings[def.key] ?? def.default]));
}

export function aiPresets(defs: readonly SettingDef[], defaults: Settings): NamedPreset[] {
  return AI_LEVELS.map(({ label, ms }) => ({
    id: 'builtin:' + ms, name: label, settings: activeSettings(defs, { ...defaults, timeLimitMs: ms }),
  }));
}

export function describeAi(settings: Settings): string {
  const values = [];
  if ('timeLimitMs' in settings) values.push(`限时 ${Number(settings['timeLimitMs']) / 1000} 秒`);
  if ('iterations' in settings) values.push(`模拟 ${formatCount(Number(settings['iterations']))} 次`);
  if ('depth' in settings) values.push(`深度 ${settings['depth']} 层`);
  if ('exploration' in settings) values.push(`探索 ${settings['exploration']}`);
  if ('temperature' in settings) values.push(`温度 ${settings['temperature']}`);
  return values.join(' · ');
}

function evaluation(name: string, values: Settings): NamedPreset {
  const settings = activeSettings(RATE_SETTINGS, { ...appSettingDefaults(), ...values });
  return { id: 'builtin:' + name, name, settings };
}

export const ratePresets = [
  evaluation('轻量', { winRateTimeLimitMs: 120, winRatePlayouts: 2048 }),
  evaluation('常规', {}),
  evaluation('精细', { winRateTimeLimitMs: 1500, winRatePlayouts: 50_000 }),
  evaluation('逐手对弈', { winRateMethod: 'duel' }),
  evaluation('关闭胜率', { winRateMethod: 'off' }),
];

export function describeEvaluation(settings: Settings): string {
  if (settings['winRateMethod'] === 'off') return '仅评估规则的公平性';
  if (settings['winRateMethod'] === 'duel') {
    return `每步最多模拟 ${formatCount(Number(settings['winRateMovePlayouts']))} 次 · 共 ${2 * Number(settings['winRatePairs'])} 局`;
  }
  const values = ['快速模拟'];
  if ('winRateTimeLimitMs' in settings) values.push(`限时 ${Number(settings['winRateTimeLimitMs']) / 1000} 秒`);
  if ('winRatePlayouts' in settings) values.push(`上限 ${formatCount(Number(settings['winRatePlayouts']))} 次`);
  return values.join(' · ');
}
