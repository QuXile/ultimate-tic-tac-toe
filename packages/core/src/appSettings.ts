import { DEFAULT_MOVE_DELAY_MS } from './session';
import { EVALUATIONS, OPENING_SETTINGS } from './evaluation';
import { withDefaults } from './settings';
import type { SettingDef, SettingValue, Settings, WinRateBudget } from './types';

export const MATCH_SETTINGS: readonly SettingDef[] = [
  {
    key: 'moveDelayMs',
    label: 'AI 落子间隔（毫秒）',
    type: 'int',
    default: DEFAULT_MOVE_DELAY_MS,
    min: 0,
    max: 300_000,
    description: '两手之间的最短间隔。设为 0 时算完即落子。',
  },
  { key: 'alternate', label: '新局自动换边', type: 'bool', default: false,
    description: '点「重新开始」时换边，已手动换边则跳过。' },
];

export const ROOM_SETTINGS = [
  { key: 'allowChat', label: '允许文字聊天', type: 'bool', default: true,
    description: '关闭后仍可查看已有消息。' },
  { key: 'allowVoice', label: '允许语音通话', type: 'bool', default: true,
    description: '加入时默认关麦。关闭后全员退出通话。' },
  { key: 'allowHints', label: '允许落子建议', type: 'bool', default: false,
    description: '轮到自己或有权代下时能查看建议。关闭后实战隐藏候选和评级。' },
  { key: 'allowRates', label: '允许 AI 评估', type: 'bool', default: true,
    description: '关闭后隐藏胜率、评级和公平性评估。若允许建议，只显示灯泡。' },
  { key: 'approveSeats', label: '入座需房主同意', type: 'bool', default: false,
    description: '也适用于让座。接替玩家始终需本人同意，接替 AI 需房主同意。' },
  { key: 'allowUndo', label: '允许申请悔棋', type: 'bool', default: true,
    description: '可撤到指定步。房主代 AI 确认，实战撤销后暂停。' },
  { key: 'allowBranches', label: '允许棋手申请分支和推演', type: 'bool', default: true,
    description: '新建分支、切换实战和推演需房主及在座棋手同意。回看只影响自己。' },
  { key: 'guestPause', label: '允许访客暂停和继续', type: 'bool', default: false,
    description: '仅限在座访客，也可申请替 AI 落一子。分支另需许可，开局仍由房主控制。' },
] as const satisfies readonly SettingDef[];

export type RoomOptions = Readonly<Record<typeof ROOM_SETTINGS[number]['key'], boolean> & Pick<AppSettings, 'moveDelayMs' | 'alternate'>>;

export function roomOptions(values: Settings): RoomOptions {
  return withDefaults([...ROOM_SETTINGS, ...MATCH_SETTINGS], values) as RoomOptions;
}

const humanHints = (s: Settings) => s['hintTurns'] === 'human' || s['hintTurns'] === 'both';
const aiHints = (s: Settings) => s['hintTurns'] === 'ai' || s['hintTurns'] === 'both';

export const HINT_SETTINGS: readonly SettingDef[] = [
  {
    key: 'hintTurns', label: '自动建议', type: 'select', default: 'off',
    options: [
      { value: 'off', label: '关闭' }, { value: 'human', label: '人类回合' },
      { value: 'ai', label: 'AI 回合' }, { value: 'both', label: '双方回合' },
    ],
    description: '收起后本回合不再提示。回看和推演时需手动开启。',
  },
  {
    key: 'hintDelaySeconds', label: '人类建议延迟（秒）', type: 'float', default: 5, min: 0, max: 7_200,
    visibleWhen: humanHints,
    description: '从回合开始计时，暂停时停表。可提前计算，到时显示。',
  },
  {
    key: 'aiHintDelaySeconds', label: 'AI 建议延迟（秒）', type: 'float', default: 0, min: 0, max: 7_200,
    visibleWhen: aiHints,
    description: '从回合开始计时，暂停时仍生效。AI 不等待建议。',
  },
];

// 对局建议和分析共用同一项，沿用原键以保留已选的显示范围。
export const CANDIDATE_MARKS: SettingDef = {
  key: 'hintMarks', label: '候选落点', type: 'select', default: 'all',
  options: [
    { value: 'all', label: '全部' }, { value: 'key', label: '重点' },
    { value: 'hover', label: '仅悬停' }, { value: 'off', label: '关闭' },
  ],
  description: '对局建议与分析共用。选「重点」时可悬停或聚焦查看其余候选。关闭后仍标出建议位置。',
};

export const VIEW_SETTINGS: readonly SettingDef[] = [
  {
    key: 'showAhead',
    label: '回看时显示未来的落子',
    type: 'bool',
    default: true,
    description: '后续棋子以浅色显示。',
  },
  {
    key: 'showNoteBanner',
    label: '跳转时显示备注横幅',
    type: 'bool',
    default: false,
    description: '落子或跳转时在顶栏显示。',
  },
  {
    key: 'hoverBoardPreview',
    label: '悬停棋谱时预览棋盘',
    type: 'bool',
    default: false,
    description: '停留半秒预览，移开即恢复。',
  },
];

export const APP_SETTINGS: readonly SettingDef[] = [
  ...MATCH_SETTINGS,
  ...ROOM_SETTINGS,
  ...HINT_SETTINGS, CANDIDATE_MARKS,
  ...OPENING_SETTINGS,
  ...VIEW_SETTINGS,
];

interface AppSettings {
  readonly moveDelayMs: number;
  readonly alternate: boolean;
  readonly hintDelayMs: number | null;
  readonly aiHintDelayMs: number | null;
  readonly fairnessBudget: WinRateBudget;
  readonly heatmapBudget: WinRateBudget;
  readonly fairnessTolerance: number;
  readonly heatmapTolerance: number;
  readonly showAhead: boolean;
  readonly showNoteBanner: boolean;
  readonly hoverBoardPreview: boolean;
}

const fields = new Map(APP_SETTINGS.map(def => [def.key, def]));

export function appSettingDefaults(): Settings {
  return withDefaults(APP_SETTINGS, {});
}

export function normalizeAppSetting(key: string, value: SettingValue): SettingValue {
  const def = fields.get(key);
  if (!def) throw new Error(`无法识别应用设置「${key}」`);
  if (def.type === 'bool') return typeof value === 'boolean' ? value : def.default;
  if (def.type === 'text') return typeof value === 'string' ? value : def.default;
  if (def.type === 'select') return def.options?.some(o => o.value === value) ? value : def.default;
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return def.default;
  return Math.min(def.max!, Math.max(def.min!, def.type === 'int' ? Math.trunc(n) : n));
}

export function normalizeAppSettings(values: Settings): Settings {
  const out: Record<string, SettingValue> = {};
  for (const def of APP_SETTINGS) out[def.key] = normalizeAppSetting(def.key, values[def.key] ?? def.default);
  // 旧版选「仅首步热力图」时，无论是否勾选单独设置都使用逐格参数。
  const mapOnly = values['openingEnabled'] !== undefined && !out['fairnessEnabled'] && out['heatmapEnabled'];
  if (values['separateHeatmap'] === undefined || mapOnly && !out['separateHeatmap']) {
    out['separateHeatmap'] = ['Method', 'Search', 'MovePlayouts', 'Visits']
      .some(key => out['fairness' + key] !== out['heatmap' + key]);
  }
  if (values['openingEnabled'] === false) out['fairnessEnabled'] = out['heatmapEnabled'] = false;
  if (values['hintTurns'] === undefined) {
    // 早期版本分别开关，两项延迟已使用各自的键。
    const human = values['autoHint'] === true, ai = values['autoAiHint'] === true;
    out['hintTurns'] = human ? ai ? 'both' : 'human' : ai ? 'ai' : 'off';
  } else if (values['aiHintDelaySeconds'] === undefined && values['hintDelaySeconds'] !== undefined) {
    // 共用延迟的版本只保存了一项。首次读取时两方沿用同一值。
    out['aiHintDelaySeconds'] = out['hintDelaySeconds']!;
  }
  return out;
}

export function resolveAppSettings(values: Settings, shared: Settings = {}): AppSettings {
  const raw = normalizeAppSettings(values);
  return {
    moveDelayMs: Number(raw['moveDelayMs']),
    alternate: raw['alternate'] === true,
    hintDelayMs: humanHints(raw) ? Math.round(Number(raw['hintDelaySeconds']) * 1000) : null,
    aiHintDelayMs: aiHints(raw) ? Math.round(Number(raw['aiHintDelaySeconds']) * 1000) : null,
    fairnessBudget: EVALUATIONS.fairness.budget(raw, shared),
    heatmapBudget: EVALUATIONS.heatmap.budget(raw, shared),
    fairnessTolerance: Number(raw['fairnessTolerance']),
    heatmapTolerance: Number(raw['heatmapTolerance']),
    showAhead: raw['showAhead'] !== false,
    showNoteBanner: raw['showNoteBanner'] === true,
    hoverBoardPreview: raw['hoverBoardPreview'] === true,
  };
}
