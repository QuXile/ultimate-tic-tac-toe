import type { Grid } from '../grid';
import type { AIFactory, Rule } from '../rule';
import { checkSettings } from '../settings';
import type { Player, Rng, SettingDef, Settings } from '../types';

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
  { label: '快速', ms: 120 },
  { label: '常规', ms: 600 },
  { label: '深思', ms: 3000 },
] as const;
export const NORMAL = AI_LEVELS[1];
export const SEARCH_MS_MAX = 120_000;
export const TEMPERATURE = { key: 'temperature', label: '温度', type: 'float', default: 0, min: 0, max: 10 } as const;

const time = { key: 'timeLimitMs', default: NORMAL.ms, min: 1, max: SEARCH_MS_MAX };

export function searchSettings(work: BudgetSpec, label: string, unit: string, description: SettingDef['description']): SettingDef[] {
  return [
    {
      key: 'budget', label: '搜索上限', type: 'select', default: 'time',
      options: [
        { value: 'time', label: '按时间自动' },
        { value: 'work', label: '固定' + unit },
        { value: 'both', label: '时间和' + unit },
      ],
    },
    {
      ...time, label: '每步限时（毫秒）', type: 'int', visibleWhen: s => s['budget'] !== 'work',
      description: (_, s) => s['budget'] === 'both'
        ? '达到任一上限即停止。'
        : `按设备和局面调整${unit}。只剩一种走法或已知结果时可提前结束。`,
    },
    { ...work, label, type: 'int', visibleWhen: s => s['budget'] !== 'time', description },
  ];
}

export function searchBudget(settings: Settings, work: BudgetSpec) {
  const mode = settings['budget'] ?? 'time';
  return {
    amount: mode === 'time' ? work.max : readBudget(settings, work),
    timeLimitMs: mode === 'work' ? 0 : readBudget(settings, time),
  };
}

export function resolveAiSettings(factory: AIFactory, stored: Settings | undefined): Settings {
  return checkSettings(factory.settings(), stored ?? {}).values;
}

export function softmaxSelect<T>(items: readonly T[], scores: readonly number[], temperature: number, rng: Rng): T {
  if (!items.length) throw new Error('没有候选项');
  if (items.length !== scores.length) throw new Error('候选项和分数数量不一致');
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i]! > scores[best]!) best = i;
  if (temperature <= 0 || items.length === 1) return items[best]!;
  const max = scores[best]!;
  const weights = scores.map(score => Math.exp((score - max) / temperature));
  let remaining = rng.next() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < weights.length; i++) {
    remaining -= weights[i]!;
    if (remaining < 0) return items[i]!;
  }
  return items[best]!;
}
