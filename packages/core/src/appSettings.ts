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

const humanHints = (s: Settings) => s['hintTurns'] === 'human' || s['hintTurns'] === 'both';
const aiHints = (s: Settings) => s['hintTurns'] === 'ai' || s['hintTurns'] === 'both';

export const HINT_SETTINGS: readonly SettingDef[] = [
  {
    key: 'hintTurns', label: '自动建议', type: 'select', default: 'off',
    options: [
      { value: 'off', label: '关闭' }, { value: 'human', label: '人类回合' },
      { value: 'ai', label: 'AI 回合' }, { value: 'both', label: '双方回合' },
    ],
    description: '收起建议后，本回合不再自动显示。回看和推演时只接受手动请求。',
  },
  {
    key: 'hintDelaySeconds', label: '人类建议延迟（秒）', type: 'float', default: 5, min: 0, max: 7_200,
    visibleWhen: humanHints,
    description: '从人类回合开始计时，暂停时停止。可以提前计算，到时再显示。设为 0 秒立即计算。',
  },
  {
    key: 'aiHintDelaySeconds', label: 'AI 建议延迟（秒）', type: 'float', default: 0, min: 0, max: 7_200,
    visibleWhen: aiHints,
    description: '从 AI 回合开始计时。设为 0 秒立即计算，暂停时也生效。AI 不会等待建议。',
  },
];

// 对局建议和分析共用同一项，沿用原键以保留已选的显示范围。
export const CANDIDATE_MARKS: SettingDef = {
  key: 'hintMarks', label: '候选落点', type: 'select', default: 'all',
  options: [
    { value: 'all', label: '全部' }, { value: 'key', label: '重点' },
    { value: 'hover', label: '仅悬停' }, { value: 'off', label: '关闭' },
  ],
  description: '对局请求建议后和分析时共用。选「重点」时也可悬停或聚焦查看其他候选。关闭后仍保留推荐位置的蓝色光晕。',
};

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
  ...HINT_SETTINGS, CANDIDATE_MARKS,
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

export function resolveAppSettings(values: Settings): AppSettings {
  const raw = normalizeAppSettings(values);
  return {
    moveDelayMs: Number(raw['moveDelayMs']),
    alternate: raw['alternate'] === true,
    hintDelayMs: humanHints(raw) ? Math.round(Number(raw['hintDelaySeconds']) * 1000) : null,
    aiHintDelayMs: aiHints(raw) ? Math.round(Number(raw['aiHintDelaySeconds']) * 1000) : null,
    fairnessBudget: EVALUATIONS.fairness.budget(raw),
    heatmapBudget: EVALUATIONS.heatmap.budget(raw),
    fairnessTolerance: Number(raw['fairnessTolerance']),
    heatmapTolerance: Number(raw['heatmapTolerance']),
    showAhead: raw['showAhead'] !== false,
    showNoteBanner: raw['showNoteBanner'] === true,
    hoverBoardPreview: raw['hoverBoardPreview'] === true,
  };
}
