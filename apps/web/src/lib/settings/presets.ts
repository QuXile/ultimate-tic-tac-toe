import {
  AI_LEVELS, BUILTIN_PRESETS, levelSettings, formatCount, formatMargin, withDefaults,
  type NamedPreset, type SearchProfile, type SettingDef, type Settings,
} from '@uttt/core';
import { settingsEqual } from './format';
import { readValues, record } from '../storage';

const reserved = new Set(BUILTIN_PRESETS.map(p => p.id));

export function readPresets(raw: unknown): NamedPreset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NamedPreset[] = [];
  for (const entry of raw) {
    const { id, name, settings, tags, description } = record(entry);
    if (typeof id !== 'string' || !id || seen.has(id) || reserved.has(id) || id.startsWith('builtin:')) continue;
    if (typeof name !== 'string' || !name.trim()) continue;
    seen.add(id);
    out.push({
      id, name: name.trim(), settings: readValues(settings),
      ...typeof description === 'string' && description.trim() ? { description: description.trim() } : {},
      ...Array.isArray(tags) ? { tags: [...new Set(tags.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim()))] } : {},
    });
  }
  return out;
}

export function currentPreset(presets: readonly NamedPreset[], draft: Settings) {
  return presets.find(preset => settingsEqual(preset.settings, draft));
}

export function activeSettings(defs: readonly SettingDef[], settings: Settings): Settings {
  return Object.fromEntries(defs
    .filter(def => def.type !== 'text' && !['noteInfo', 'strategy'].includes(def.key) && !def.key.endsWith('Strategy') && def.visibleWhen?.(settings) !== false)
    .map(def => [def.key, settings[def.key] ?? def.default]));
}

export function aiPresets(defs: readonly SettingDef[], defaults: Settings, profile: SearchProfile, valueOnly = false): NamedPreset[] {
  const heads = 'model' in defaults ? valueOnly ? 'value' : 'dual' : undefined;
  return AI_LEVELS.map((level, i) => ({
    id: 'builtin:level-' + i, name: level.label,
    settings: activeSettings(defs, { ...defaults, ...levelSettings(level, profile, heads) }),
  }));
}

export function describeAi(settings: Settings): string {
  const values = [];
  if ('mode' in settings) values.push(settings['mode'] === 'policy' ? '直接选点' : '引导搜索');
  if ('visits' in settings) values.push(`访问 ${formatCount(Number(settings['visits']))} 次`);
  if ('timeLimitMs' in settings) values.push(`限时 ${Number(settings['timeLimitMs']) / 1000} 秒`);
  if ('iterations' in settings) values.push(`模拟 ${formatCount(Number(settings['iterations']))} 次`);
  if ('depth' in settings) values.push(settings['depth'] === AI_LEVELS[3].depth ? '深度上限为剩余空格数' : `深度 ${settings['depth']} 层`);
  if (settings['nodeLimit']) values.push(`至多 ${formatCount(Number(settings['nodeLimit']))} 节点`);
  if ('exploration' in settings) values.push(`探索 ${settings['exploration']}`);
  if ('temperature' in settings) values.push(`温度 ${settings['temperature']}`);
  return values.join(' · ');
}

export function evaluationPresets(defs: readonly SettingDef[], target: 'fairness' | 'heatmap', neural: boolean) {
  function preset(name: string, values: Settings): NamedPreset {
    const settings = activeSettings(defs, { ...withDefaults(defs, values), [target + 'Engine']: neural ? 'gnn' : 'mcts' });
    return { id: 'builtin:' + name, name, settings };
  }
  const search = target + 'Search', method = target + 'Method';
  return neural ? [
    preset('直接预测', { [search]: 'value' }),
    preset('逐手对弈', { [search]: 'verify' }),
    preset('深入对弈', { [search]: 'verify', [target + 'Visits']: 64 }),
  ] : [
    preset('快速模拟', {}),
    preset('逐手对弈', { [method]: 'duel' }),
    preset('深入对弈', { [method]: 'duel', [target + 'MovePlayouts']: 2000 }),
  ];
}

export function describeEvaluation(settings: Settings): string {
  for (const prefix of ['fairness', 'heatmap']) {
    const method = settings[prefix + 'Method'] ?? settings[prefix + 'Search'];
    const goal = settings[prefix + 'Tolerance'];
    const note = goal === 0 ? ' · 持续评估' : goal ? ' · 目标 ' + formatMargin(Number(goal)) : '';
    if (method === 'quick') return `每批模拟 ${formatCount(Number(settings[prefix + 'Playouts']))} 次` + note;
    if (method === 'duel') return `每步最多模拟 ${formatCount(Number(settings[prefix + 'MovePlayouts']))} 次` + note;
    if (method === 'value') return prefix === 'heatmap' ? '直接预测首步' : '比较合法首步';
    if (method === 'verify') return `逐手对弈 · 每步访问 ${settings[prefix + 'Visits']} 次 · 探索 ${settings[prefix + 'Exploration']}` + note;
  }
  return '自定义评估';
}
