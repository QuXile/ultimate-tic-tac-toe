import { MAX_MOVES, type Grid } from '../grid';
import type { AIFactory, Rule } from '../rule';
import { checkSettings } from '../settings';
import type { SearchProfile } from './strategy';
import type { Player, SettingDef, Settings } from '../types';

// 浏览器可能延后强制终止忙碌的线程。支持共享内存时也在每批搜索间主动退出。
export const searchControl = {
  stop: undefined as Int32Array | undefined,
  get cancelled() { return !!this.stop && !!Atomics.load(this.stop, 0); },
  check() {
    if (this.cancelled) throw new Error('搜索已取消');
  },
};

export function gridOf(state: unknown): Grid {
  return (state as { grid: Grid }).grid;
}

export function requireCurrent<S>(rule: Rule<S>, state: S, player: Player): void {
  const current = rule.current(state);
  if (current !== player) throw new Error(`轮到的是玩家 ${current}，无法替玩家 ${player} 落子。`);
}

export function readNumber(settings: Settings, key: string, fallback: number, min: number, max: number): number {
  const value = Number(settings[key]);
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback));
}

export interface BudgetSpec {
  readonly key: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
}

export function readBudget(settings: Settings, spec: BudgetSpec): number {
  return Math.round(readNumber(settings, spec.key, spec.default, spec.min, spec.max));
}

export function readSwitch(settings: Settings, key: string, fallback: boolean): boolean {
  const raw = settings[key];
  if (typeof raw === 'boolean') return raw;
  return raw === 'true' || (raw !== 'false' && fallback);
}

export const AI_LEVELS = [
  { label: '初级', iterations: 128, depth: 2, nodeLimit: 0, visits: 4, valueVisits: 7 },
  { label: '中级', iterations: 16_384, depth: 8, nodeLimit: 150_000, visits: 16, valueVisits: 96 },
  { label: '高级', iterations: 524_288, depth: 14, nodeLimit: 1_000_000, visits: 64, valueVisits: 768 },
  { label: '极致', iterations: 8_000_000, depth: MAX_MOVES, nodeLimit: 256_000_000, visits: 16_384, valueVisits: 16_384 },
] as const;

export function modelExploration(heads: 'dual' | 'value' = 'dual') {
  return heads === 'value' ? .45 : 1.5;
}

export function levelSettings(level: typeof AI_LEVELS[number], profile: SearchProfile, heads?: 'dual' | 'value'): Settings {
  const easy = level.label === AI_LEVELS[0].label;
  const points = profile.strategy === 'points' || profile.strategy === 'cross';
  if (heads) return {
    budget: 'work', mode: 'puct', visits: heads === 'value' ? level.valueVisits : level.visits,
    exploration: modelExploration(heads),
    temperature: easy && heads === 'dual' ? (points ? 1.5 : 2) : 0,
  };
  return {
    budget: 'work', depth: level.depth, nodeLimit: level.nodeLimit,
    iterations: easy && points ? 448 : level.iterations, temperature: 0,
  };
}

export const NORMAL = AI_LEVELS[1];
export const STRONGEST = AI_LEVELS[3];
export const SEARCH_MS_MAX = 600_000;
export const TEMPERATURE = { key: 'temperature', label: '温度', type: 'float', default: 0, min: 0, max: 10 } as const;

const time = { key: 'timeLimitMs', default: 600, min: 1, max: SEARCH_MS_MAX };

export function searchSettings(unit: string, ...limits: SettingDef[]): SettingDef[] {
  return [
    {
      key: 'budget', label: '搜索上限', type: 'select', default: 'work',
      options: [
        { value: 'work', label: '固定' + unit },
        { value: 'time', label: '按时间自动' },
        { value: 'both', label: '时间和' + unit },
      ],
    },
    {
      ...time, label: '每步限时（毫秒）', type: 'int', visibleWhen: s => s['budget'] !== 'work',
      description: (_, s) => s['budget'] === 'both'
        ? '达到任一上限即停止。'
        : `按设备和局面调整${unit}。达到搜索量上限、只剩一种走法或已知结果时可提前结束。`,
    },
    ...limits.map(field => ({ ...field, visibleWhen: (s: Settings) => s['budget'] !== 'time' })),
  ];
}

export function searchBudget(settings: Settings, work: BudgetSpec) {
  const mode = settings['budget'] ?? 'work';
  return {
    amount: mode === 'time' ? work.max : readBudget(settings, work),
    timeLimitMs: mode === 'work' ? 0 : readBudget(settings, time),
  };
}

export function resolveAiSettings(factory: AIFactory, stored: Settings = {}): Settings {
  return checkSettings(factory.settings(), stored).values;
}
