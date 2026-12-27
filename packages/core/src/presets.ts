import type { Position } from './engine';
import { createPosition, defaultSettings, gameSettings } from './mechanics';
import { withDefaults } from './settings';
import type { SettingValue, Settings } from './types';

export interface NamedPreset {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly settings: Settings;
}

export const PRESET_NAME_MAX = 16;

const side = { firstBoards: 'side', firstCells: 'center' };
const conquest = { winMacro: false, target: -1, ranking: 'territory' };
const scoring = {
  firstBoards: 'center', firstCells: 'side', banX: 'never', banO: 'never',
  ownership: 'none', winMacro: false, localWeight: 1, ranking: 'score,fewer',
};

export const BUILTIN_PRESETS: readonly NamedPreset[] = [
  { id: 'standard-default', name: '标准规则', tags: ['经典', '连宫'], settings: {},
    description: '宫内首次连线即获得该宫，双方不能再在此落子。让自己的三个宫连成一线即胜。' },
  { id: 'conquest-default', name: '抢宫规则', tags: ['经典', '抢宫'], settings: conquest,
    description: '先获得五宫即胜，无人达到时比归属宫数。' },
  { id: 'scoring-default', name: '宫内连线', tags: ['经典', '计分'], settings: { ...scoring, unavailable: 'end' },
    description: '每条宫内连线得一分。对方被送到满宫时立即结算。' },
  { id: 'scoring-cross-balanced', name: '跨宫连线', tags: ['经典', '计分', '跨宫'],
    description: '每条宫内线或跨宫线得一分。对方被送到满宫时立即结算。',
    settings: { ...scoring, unavailable: 'end', firstBoards: 'corner', firstCells: 'center', crossWeight: 1 } },
  { id: 'standard-cancel', name: '双线抵消', tags: ['连宫', '归属可变'],
    description: '连线后本方停手，对方仍能在此连线，永久抵消归属。大盘未连线时比宫数。',
    settings: { ...side, banX: 'ownLine', banO: 'ownLine', ownership: 'cancel', ranking: 'territory' } },
  { id: 'conquest-retake', name: '轮番夺宫', tags: ['抢宫', '归属可变'],
    description: '已有归属的宫只允许对手落子。对手连出新线就能夺回该宫，先拥有五宫即胜。',
    settings: { ...side, ...conquest, banX: 'owned', banO: 'owned', ownership: 'last' } },
  { id: 'conquest-first', name: '先到先得', tags: ['抢宫'],
    description: '首条线决定归属。本方无法再连线的宫不能下。先得五宫即胜，结算时同数则先达到者胜。',
    settings: { ...side, ...conquest, banX: 'ownStuck', banO: 'ownStuck', ranking: 'territory,earlier' } },
  { id: 'scoring-exclusive', name: '独占计分', tags: ['计分'],
    description: '抢先连线后，只有本方能在此继续得分。目标宫不可用时可另选一宫。',
    settings: { ...scoring, firstCells: 'corner', banX: 'otherLine', banO: 'otherLine' } },
  { id: 'line-points', name: '连宫争分', tags: ['连宫', '计分', '跨宫'],
    description: '大盘连线即胜。若无人连成，先比宫内和跨宫的总分，再比归属宫数。',
    settings: { ...side, localWeight: 1, crossWeight: 1, ranking: 'score,territory' } },
  { id: 'territory-sprint', name: '限手夺旗', tags: ['抢宫', '计分', '归属可变', '限手'],
    description: '限 48 手。每条宫内线得 1 分，当前每个归属宫值 3 分，可随新连线夺回。先得 12 分即胜。',
    settings: { ...side, winMacro: false, ownership: 'last', banX: 'never', banO: 'never',
      limit: 48, goalScore: 12, localWeight: 1, boardWeight: 3, ranking: 'score,territory' } },
];

export function presetSettings(source: NamedPreset | string): Settings {
  const preset = typeof source === 'string' ? BUILTIN_PRESETS.find(p => p.id === source) : source;
  if (!preset) throw new Error('找不到规则预设。');
  return withDefaults(gameSettings, preset.settings);
}

export function diffSettings(values: Settings): Settings {
  const out: Record<string, SettingValue> = {};
  for (const key of Object.keys(defaultSettings)) {
    const value = values[key];
    if (value !== undefined && value !== defaultSettings[key]) out[key] = value;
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

// AI 按首步之后仍生效的规则匹配。预设名称和存档仍保留完整的首步限制。
function gameplay(s: Position) {
  return JSON.stringify([s.grid, s.goals, s.ban, s.unavailable, s.routes]);
}

const byGameplay = new Map<string, string>();

export function identifyPreset(s: Position) {
  if (!byGameplay.size) for (const p of BUILTIN_PRESETS) {
    byGameplay.set(gameplay(createPosition(presetSettings(p))), p.id);
  }
  return byGameplay.get(gameplay(s));
}

export function aiPresetFor(settings: Settings) {
  return identifyPreset(createPosition(settings));
}

export function ruleName(settings: Settings, saved: readonly NamedPreset[] = []) {
  const values = diffSettings(settings);
  const keys = Object.keys(values);
  const same = (p: NamedPreset) => keys.length === Object.keys(p.settings).length &&
    keys.every(key => p.settings[key] === values[key]);
  return (BUILTIN_PRESETS.find(same) ?? saved.find(same))?.name ?? '自定义规则';
}
