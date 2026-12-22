import { DEFAULT_MOVE_DELAY_MS } from './session';
import { formatPercent1 } from './format';
import { withDefaults } from './settings';
import type { SettingDef, SettingValue, Settings, WinRateBudget } from './types';
import { DEFAULT_PLAYOUTS, DEFAULT_TIME_LIMIT_MS, MAX_PLAYOUTS, worstCaseError95 } from './winRate';

export const MATCH_SETTINGS: readonly SettingDef[] = [
  {
    key: 'moveDelayMs',
    label: 'AI 落子间隔（毫秒）',
    type: 'int',
    default: DEFAULT_MOVE_DELAY_MS,
    min: 0,
    max: 60_000,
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
  { key: 'allowRates', label: '允许局面评估', type: 'bool', default: true,
    description: '各自评估。关闭后对局、棋谱和图表隐藏胜率。' },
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
    max: 3600,
    visibleWhen: values => values['autoHint'] === true,
    description: '从本回合开始计时，暂停时停止计时。设为 0 时，AI 算好就显示。',
  },
];

export const RATE_SETTINGS: readonly SettingDef[] = [
  {
    key: 'winRateMethod', label: '评估方式', type: 'select', default: 'quick',
    options: [
      { value: 'quick', label: '快速模拟' },
      { value: 'duel', label: '逐手对弈' },
      { value: 'off', label: '关闭胜率' },
    ],
    description: value => value === 'duel' ? '双方每步都用 MCTS 重新选点。每完成两局更新一次，中断的那组不计入结果。'
      : value === 'off' ? '对局和棋谱不再计算胜率。规则页仍用快速模拟评估开局。'
      : 'MCTS 在同一棵搜索树上反复探索，再用简单策略和随机选点下到终局。',
  },
  {
    key: 'winRateLimit', label: '模拟上限', type: 'select', default: 'both',
    visibleWhen: s => s['winRateMethod'] === 'quick',
    options: [
      { value: 'both', label: '时间和次数' },
      { value: 'time', label: '按时间自动' },
      { value: 'work', label: '固定次数' },
    ],
    description: value => value === 'both' ? '达到任一上限就停止。'
      : value === 'time' ? '自动调节，每个局面最多模拟 100 万次。'
      : '次数固定，耗时随设备和局面变化。',
  },
  {
    key: 'winRatePlayouts', label: '模拟次数', type: 'int',
    default: DEFAULT_PLAYOUTS, min: 1, max: MAX_PLAYOUTS,
    visibleWhen: s => s['winRateMethod'] === 'quick' && s['winRateLimit'] !== 'time',
    description: value => {
      const half = worstCaseError95(Number(value));
      return half === null ? '' : `若完成设定次数且各次模拟相互独立，胜率为 50% 时的近似 95% 抽样误差为 ±${formatPercent1(half)}。`;
    },
  },
  {
    key: 'winRateTimeLimitMs', label: '每个局面限时（毫秒）', type: 'int',
    default: DEFAULT_TIME_LIMIT_MS, min: 1, max: 60_000,
    visibleWhen: s => s['winRateMethod'] === 'quick' && s['winRateLimit'] !== 'work',
  },
  {
    key: 'winRateMovePlayouts', label: '每步模拟次数', type: 'int',
    default: 500, min: 1, max: 24_000,
    visibleWhen: s => s['winRateMethod'] === 'duel',
    description: '双方使用相同的搜索上限。棋盘越大、次数越多，完成一局越慢。',
  },
  {
    key: 'winRatePairs', label: '每个局面的对弈组数', type: 'int',
    default: 16, min: 1, max: 1000,
    visibleWhen: s => s['winRateMethod'] === 'duel',
    description: value => `每组两局，第二局交换双方。每个局面共对弈 ${Number(value) * 2} 局，规则页不限组数。`,
  },
  {
    key: 'showSpecWinRate', label: '推演时也评估胜率', type: 'bool', default: false,
    visibleWhen: s => s['winRateMethod'] !== 'off',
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
  ...RATE_SETTINGS,
  ...VIEW_SETTINGS,
];

interface AppSettings {
  readonly moveDelayMs: number;
  readonly alternate: boolean;
  readonly hintDelayMs: number | null;
  readonly winRateBudget: WinRateBudget;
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
  const mode = raw['winRateMethod'];
  const limit = raw['winRateLimit'];
  return {
    moveDelayMs: Number(raw['moveDelayMs']),
    alternate: raw['alternate'] === true,
    hintDelayMs: raw['autoHint'] === true ? Math.round(Number(raw['hintDelaySeconds']) * 1000) : null,
    winRateBudget: mode === 'duel' ? {
      playouts: 2 * Number(raw['winRatePairs']), timeLimitMs: 0, movePlayouts: Number(raw['winRateMovePlayouts']),
    } : {
      playouts: mode === 'quick' && limit !== 'time' ? Number(raw['winRatePlayouts']) : 0,
      timeLimitMs: mode === 'quick' && limit !== 'work' ? Number(raw['winRateTimeLimitMs']) : 0,
    },
    showSpecWinRate: raw['showSpecWinRate'] === true,
    showAhead: raw['showAhead'] !== false,
    showNoteBanner: raw['showNoteBanner'] === true,
    hoverBoardPreview: raw['hoverBoardPreview'] === true,
  };
}
