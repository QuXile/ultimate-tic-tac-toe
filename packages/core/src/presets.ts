import { resolveGrid } from './grid';
import { customOpening } from './mechanics/opening';
import { symmetricPositions } from './mechanics/symmetry';
import { conquestRule, scoringRule, standardRule } from './rules';
import type { AnyRule } from './rule';
import { withDefaults } from './settings';
import type { SettingValue, Settings } from './types';

export interface NamedPreset {
  readonly id: string;
  readonly name: string;
  readonly settings: Settings;
}

export interface Preset extends NamedPreset {
  readonly ruleId: string;
}

export const PRESET_NAME_MAX = 16;

function opening(board: number, cell: number, side = 3) {
  const grid = resolveGrid({ cols: side, rows: side, k: 3 });
  const masks = new Array<number>(grid.cells).fill(0);
  for (const pos of symmetricPositions(grid, board - 1, cell - 1)) {
    masks[Math.floor(pos / grid.cells)]! |= 1 << (pos % grid.cells);
  }
  return customOpening(grid, masks);
}

export const BUILTIN_PRESETS: readonly Preset[] = [
  { id: 'standard-default', ruleId: standardRule.meta.id, name: '默认', settings: {} },
  { id: 'standard-opposite', ruleId: standardRule.meta.id, name: '反向九宫',
    settings: { routing: 'opposite', firstCells: opening(2, 5), race: true } },
  { id: 'standard-4', ruleId: standardRule.meta.id, name: '四阶连三',
    settings: { cols: 4, rows: 4, k: 3, firstCells: opening(1, 3, 4), race: true } },
  { id: 'conquest-default', ruleId: conquestRule.meta.id, name: '过半获胜',
    settings: { firstCells: opening(2, 2), lockWhen: 'bothStuck', race: true } },
  { id: 'conquest-three', ruleId: conquestRule.meta.id, name: '三宫冲刺',
    settings: { target: 3, firstCells: opening(2, 8), lockWhen: 'never', race: true } },
  { id: 'conquest-full', ruleId: conquestRule.meta.id, name: '全盘争夺',
    settings: { target: 9, firstCells: opening(2, 2), lockWhen: 'never', race: true } },
  { id: 'scoring-default', ruleId: scoringRule.meta.id, name: '宫内连线',
    settings: { firstCells: opening(2, 2), lockRoute: 'free' } },
  { id: 'scoring-cross-balanced', ruleId: scoringRule.meta.id, name: '跨宫连线',
    settings: { firstCells: 'corner-centers', lockRoute: 'free', crossLines: true } },
];

export function presetsFor(ruleId: string, all: readonly Preset[]): Preset[] {
  return all.filter((preset) => preset.ruleId === ruleId);
}

export function presetSettings(rule: AnyRule, preset: Preset): Settings {
  return withDefaults(rule.settings(), { ...rule.defaults(), ...preset.settings });
}

export function diffSettings(rule: AnyRule, values: Settings): Settings {
  const defaults = rule.defaults();
  const merged = withDefaults(rule.settings(), values);
  const out: Record<string, SettingValue> = {};
  for (const def of rule.settings()) {
    const value = merged[def.key] ?? def.default;
    if (value !== defaults[def.key]) out[def.key] = value;
  }
  return out;
}

export function presetNameError(name: string, others: readonly NamedPreset[], ignoreId?: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return '请输入预设名称。';
  if (trimmed.length > PRESET_NAME_MAX) return `预设名称最多 ${PRESET_NAME_MAX} 个字。`;
  if (others.some((preset) => preset.id !== ignoreId && preset.name === trimmed)) {
    return `「${trimmed}」已被使用，请换个名称。`;
  }
  return null;
}
