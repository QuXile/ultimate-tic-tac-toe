import { DEFAULT_MOVE_DELAY_MS } from './session';
import { EVALUATIONS } from './evaluation';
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
    description: '从上一手落子算起的最短等待时间。设为 0 时，AI 想好就落子。',
  },
  { key: 'alternate', label: '新局自动换边', type: 'bool', default: false,
    description: '结束后点「重新开始」交换先后手。已手动换边则不再交换。' },
];

export const ROOM_SETTINGS = [
  { key: 'allowChat', label: '允许文字聊天', type: 'bool', default: true,
    description: '全员可发言。关闭后仍可查看已有消息。' },
  { key: 'allowVoice', label: '允许语音通话', type: 'bool', default: true,
    description: '加入时默认关麦。关闭此项会结束全员通话。' },
  { key: 'allowHints', label: '允许落子建议', type: 'bool', default: false,
    description: '棋手可为自己查看建议。AI 回合，房主和有代下权限的棋手也可查看。关闭后，实战中也会隐藏候选和评级。' },
  { key: 'allowRates', label: '允许 AI 评估', type: 'bool', default: true,
    description: '关闭后隐藏胜率，停用棋谱评级、公平性和热力图。若允许落子建议，只显示灯泡。' },
  { key: 'approveSeats', label: '入座需房主同意', type: 'bool', default: false,
    description: '开启后，入座和让座都需房主同意。接替玩家始终需本人同意，接替 AI 始终需房主同意。' },
  { key: 'allowUndo', label: '允许申请悔棋', type: 'bool', default: true,
    description: '可撤销上步，或回看后撤到指定步。房主代 AI 确认，实战撤销后暂停。' },
  { key: 'allowBranches', label: '允许棋手申请分支和推演', type: 'bool', default: true,
    description: '新建分支、切换实战或进入推演，需房主和在座棋手同意。回看始终只影响自己。' },
  { key: 'guestPause', label: '允许访客暂停和继续', type: 'bool', default: false,
    description: '仅限已入座的访客。开启后也可向房主申请替 AI 落一子，新建分支还须允许分支申请。开局仍由房主控制。' },
] as const satisfies readonly SettingDef[];

export type RoomOptions = Readonly<Record<typeof ROOM_SETTINGS[number]['key'], boolean> & Pick<AppSettings, 'moveDelayMs' | 'alternate'>>;

export function roomOptions(values: Settings): RoomOptions {
  return withDefaults([...ROOM_SETTINGS, ...MATCH_SETTINGS], values) as RoomOptions;
}

export const HINT_SETTINGS: readonly SettingDef[] = [
  {
    key: 'hintMarks',
    label: '建议标记',
    type: 'select',
    default: 'all',
    options: [
      { value: 'all', label: '全部落点' },
      { value: 'key', label: '仅关键着' },
      { value: 'off', label: '只看灯泡' },
    ],
    description: '灯泡标出一个首选。关键着包括妙手、最快胜、最长抵抗、失误和严重失误。',
  },
  {
    key: 'autoHint',
    label: '人类回合自动建议',
    type: 'bool',
    default: false,
    description: '轮到你落子时生效。收起后，本回合不再自动显示。',
  },
  {
    key: 'hintDelaySeconds',
    label: '人类建议延迟（秒）',
    type: 'float',
    default: 5,
    min: 0,
    max: 7_200,
    visibleWhen: values => values['autoHint'] === true,
    description: '从本回合开始计时，暂停时停止。根据上次用时等提前计算，若超时则算好再显示。设为 0 时立即开始计算。',
  },
  {
    key: 'autoAiHint', label: 'AI 回合自动建议', type: 'bool', default: false,
    description: '建议与棋手独立计算，不会让 AI 等待。落子后可在棋谱查看评级。',
  },
  {
    key: 'aiHintDelaySeconds', label: 'AI 建议延迟（秒）', type: 'float', default: 0,
    min: 0, max: 7_200, visibleWhen: values => values['autoAiHint'] === true,
    description: '设为 0 时立即开始分析，暂停时也生效。若想多看一会儿，可调长对局中的 AI 落子间隔。',
  },
];

export const VIEW_SETTINGS: readonly SettingDef[] = [
  {
    key: 'showAhead',
    label: '回看时显示未来的落子',
    type: 'bool',
    default: true,
    description: '用浅色棋子标出这一步之后的落子。',
  },
  {
    key: 'showNoteBanner',
    label: '跳转时显示备注横幅',
    type: 'bool',
    default: false,
    description: '落子或跳转到有备注的一步时，在顶栏显示备注。',
  },
  {
    key: 'hoverBoardPreview',
    label: '悬停棋谱时预览棋盘',
    type: 'bool',
    default: false,
    description: '在棋谱上停留半秒可预览该步，移开即恢复。',
  },
];

export const APP_SETTINGS: readonly SettingDef[] = [
  ...MATCH_SETTINGS,
  ...ROOM_SETTINGS,
  ...HINT_SETTINGS,
  ...Object.values(EVALUATIONS).flatMap(profile => profile.all),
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
  return out;
}

export function resolveAppSettings(values: Settings): AppSettings {
  const raw = normalizeAppSettings(values);
  return {
    moveDelayMs: Number(raw['moveDelayMs']),
    alternate: raw['alternate'] === true,
    hintDelayMs: raw['autoHint'] === true ? Math.round(Number(raw['hintDelaySeconds']) * 1000) : null,
    aiHintDelayMs: raw['autoAiHint'] === true ? Math.round(Number(raw['aiHintDelaySeconds']) * 1000) : null,
    fairnessBudget: EVALUATIONS.fairness.budget(raw),
    heatmapBudget: EVALUATIONS.heatmap.budget(raw),
    fairnessTolerance: Number(raw['fairnessTolerance']),
    heatmapTolerance: Number(raw['heatmapTolerance']),
    showAhead: raw['showAhead'] !== false,
    showNoteBanner: raw['showNoteBanner'] === true,
    hoverBoardPreview: raw['hoverBoardPreview'] === true,
  };
}
