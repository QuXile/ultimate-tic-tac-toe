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

const scoring = {
  banX: 'never', banO: 'never', ownership: 'none', winMacro: false, localWeight: 1, ranking: 'score,fewer',
};
const standard = { id: 'standard-default', name: '标准规则', tags: ['经典', '连宫'], settings: {},
  description: '首步不限。宫内首次连线即占宫并封宫，连成三宫即胜。' };

// 按逐宫编辑的格式保存同一对称组。第 2 宫分别开放 2 格、1 和 3 格。
const sameSide = '3x3:0,2,0,8,0,32,0,128,0';
const outerCorners = '3x3:0,5,0,65,0,260,0,320,0';

export const BUILTIN_PRESETS: readonly NamedPreset[] = [
  standard,
  { id: 'standard-balanced', name: '优化标准', tags: ['连宫', '限定首步'],
    description: '沿用标准规则，首步限边宫中央格。',
    settings: { firstBoards: 'side', firstCells: 'center' } },
  { id: 'scoring-default', name: '宫内连线', tags: ['计分', '限定首步'],
    description: '首步限边宫同号格。宫内每线一分，送到满宫结算，同分时用子少者胜。',
    settings: { ...scoring, unavailable: 'end', firstCells: sameSide } },
  { id: 'scoring-cross-balanced', name: '宫间连线', tags: ['计分', '限定首步'],
    description: '首步限边宫外侧角格。宫内、宫间每线一分，送到满宫结算，同分时用子少者胜。',
    settings: { ...scoring, unavailable: 'end', firstCells: outerCorners, crossWeight: 1 } },
  { id: 'standard-lead', name: '连线争宫', tags: ['连宫', '归属可变', '限定首步'],
    description: '首步限边宫外侧角格。宫内线多者占宫，持平则无归属，仍可落子。连成三宫即胜，否则比占宫数。',
    settings: { firstCells: outerCorners, banX: 'never', banO: 'never', ownership: 'lead', ranking: 'territory' } },
];

// 旧棋谱、模型清单和实验记录仍需识别历史玩法，Minimax 仅支持现行玩法。
const side = { firstBoards: 'side', firstCells: 'center' };
const conquest = { winMacro: false, target: -1, ranking: 'territory' };
const historical: readonly NamedPreset[] = [
  { id: 'conquest-default', name: '抢宫规则', settings: conquest },
  { id: 'standard-cancel', name: '双线抵消',
    settings: { ...side, banX: 'ownLine', banO: 'ownLine', ownership: 'cancel', ranking: 'territory' } },
  { id: 'conquest-retake', name: '轮番夺宫',
    settings: { ...side, ...conquest, banX: 'owned', banO: 'owned', ownership: 'last' } },
  { id: 'conquest-first', name: '先到先得',
    settings: { ...side, ...conquest, banX: 'ownStuck', banO: 'ownStuck', ranking: 'territory,earlier' } },
  { id: 'scoring-exclusive', name: '独占计分',
    settings: { ...scoring, firstBoards: 'center', firstCells: 'corner', banX: 'otherLine', banO: 'otherLine' } },
  { id: 'line-points', name: '连宫争分', settings: { ...side, localWeight: 1, crossWeight: 1, ranking: 'score,territory' } },
  { id: 'territory-sprint', name: '限手夺旗', settings: { ...side, winMacro: false, ownership: 'last', banX: 'never', banO: 'never',
    limit: 48, goalScore: 12, localWeight: 1, boardWeight: 3, ranking: 'score,territory' } },
];

const known = [...BUILTIN_PRESETS, ...historical];
export function presetById(id: string) {
  return known.find(p => p.id === id);
}

export function aiRuleId(id: string) {
  return id === 'standard-balanced' ? standard.id : id;
}

export function presetSettings(source: NamedPreset | string): Settings {
  const preset = typeof source === 'string' ? presetById(source) : source;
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
  if (!byGameplay.size) for (const p of known) {
    byGameplay.set(gameplay(createPosition(presetSettings(p))), aiRuleId(p.id));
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
