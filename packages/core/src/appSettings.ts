import { DEFAULT_MOVE_DELAY_MS } from './session';
import { DEFAULT_EVALUATION, EVALUATIONS } from './evaluation';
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
    description: '仅轮到自己落子时可用，只有本人能看到建议。' },
  { key: 'allowRates', label: '允许 AI 评估', type: 'bool', default: true,
    description: '成员在本机计算。关闭后隐藏胜率，停用公平性评估和首步热力图。' },
  { key: 'approveSeats', label: '入座需房主同意', type: 'bool', default: false,
    description: '开启后，入座和让座都需房主同意。接替玩家始终需本人同意，接替 AI 始终需房主同意。' },
  { key: 'allowUndo', label: '允许申请悔棋', type: 'bool', default: true,
    description: '可撤销上步，或回看后撤到指定步。房主代 AI 确认，实战撤销后暂停。' },
  { key: 'allowBranches', label: '允许棋手申请分支和推演', type: 'bool', default: true,
    description: '新建分支、切换实战或进入推演，需房主和在座棋手同意。回看始终只影响自己。' },
  { key: 'guestPause', label: '允许访客暂停和继续', type: 'bool', default: false,
    description: '仅限已入座的访客，开局仍由房主控制。' },
] as const satisfies readonly SettingDef[];

export type RoomOptions = Readonly<Record<typeof ROOM_SETTINGS[number]['key'], boolean> & Pick<AppSettings, 'moveDelayMs' | 'alternate'>>;

export function roomOptions(values: Settings): RoomOptions {
  return withDefaults([...ROOM_SETTINGS, ...MATCH_SETTINGS], values) as RoomOptions;
}

export const HINT_SETTINGS: readonly SettingDef[] = [
  {
    key: 'autoHint',
    label: '自动显示落子建议',
    type: 'bool',
    default: false,
    description: '轮到你落子时生效。收起后，本回合不再自动显示。',
  },
  {
    key: 'hintDelaySeconds',
    label: '等待时间（秒）',
    type: 'float',
    default: 5,
    min: 0,
    max: 7_200,
    visibleWhen: values => values['autoHint'] === true,
    description: '从本回合开始计时，暂停时停止。根据上次用时等提前计算，若超时则算好再显示。设为 0 时立即开始计算。',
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
  ...DEFAULT_EVALUATION.all,
  ...Object.values(EVALUATIONS).flatMap(profile => profile.all),
  ...VIEW_SETTINGS,
];

interface AppSettings {
  readonly moveDelayMs: number;
  readonly alternate: boolean;
  readonly hintDelayMs: number | null;
  readonly winRateBudget: WinRateBudget;
  readonly fairnessBudget: WinRateBudget;
  readonly heatmapBudget: WinRateBudget;
  readonly fairnessTolerance: number;
  readonly heatmapTolerance: number;
  readonly showSpecWinRate: boolean;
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
    winRateBudget: EVALUATIONS.rates.budget(raw),
    fairnessBudget: EVALUATIONS.fairness.budget(raw),
    heatmapBudget: EVALUATIONS.heatmap.budget(raw),
    fairnessTolerance: Number(raw['fairnessTolerance']),
    heatmapTolerance: Number(raw['heatmapTolerance']),
    showSpecWinRate: raw['showSpecWinRate'] === true,
    showAhead: raw['showAhead'] !== false,
    showNoteBanner: raw['showNoteBanner'] === true,
    hoverBoardPreview: raw['hoverBoardPreview'] === true,
  };
}
