import { strategySetting } from './strategy';
import { now, readChoices, Reply, search } from './wasm';
import { moveOf, outcomes, type Position } from '../engine';
import type { AIFactory, AIInstance, AISearchContext, Rule } from '../rule';
import type { Move, Player, Rng, SettingDef, Settings } from '../types';
import { mctsInfoText, noteInfoSetting, readNoteInfo } from './searchInfo';
import { type BudgetSpec, NORMAL, STRONGEST, TEMPERATURE, readNumber, requireCurrent, searchBudget, searchSettings } from './util';

export function mctsTreeBytes(nodes: number) { return nodes * 16; }

export function countLimit(): BudgetSpec {
  return { key: 'iterations', default: NORMAL.iterations, min: 1, max: STRONGEST.iterations };
}

const explorationRange = { key: 'exploration', default: 0.56, min: 0, max: 5 };
export const MCTS_TUNING_DEFAULTS = { exploration: explorationRange.default, temperature: TEMPERATURE.default };

const tuning: readonly SettingDef[] = [
  {
    ...explorationRange,
    label: '探索系数',
    type: 'float',
    description: '数值越大，越常尝试搜索次数较少的走法。设为 0 时，试过每种走法后只按得分选择。',
  },
  {
    ...TEMPERATURE,
    description: '0 时优先选搜索次数最多的格，1 时按次数占比选择。值越大越随机。',
  },
  noteInfoSetting('每一步都记录模拟次数、用时和选中走法的占比。'),
];

interface MctsOptions {
  readonly strategy?: unknown;
  readonly iterations: number;
  readonly exploration: number;
  readonly temperature: number;
  readonly timeLimitMs?: number | null;
  readonly moveOnly?: boolean;
  readonly maxNodes?: number;
  readonly cache?: object;
  readonly rng?: Rng;
  readonly now?: () => number;
}

export function mctsSearch<S>(rule: Rule<S>, state: S, options: MctsOptions) {
  const s = state as Position;
  if (rule.outcome(state, s.grid)) throw new Error('对局已结束，无法搜索。');
  const time = options.now ?? now;
  const start = time();
  const limit = options.timeLimitMs ?? 0;
  const iterations = Math.max(0, Math.min(Math.floor(options.iterations), Math.max(2, options.maxNodes ?? STRONGEST.iterations + 1) - 1));
  const data = search(s, options.moveOnly ? 'mcts' : 'policy', iterations, options.rng,
    options.temperature, options.exploration, limit ? start + limit : 0, time, 0, options.cache, options.strategy);
  const visits = data[Reply.Visits]!;
  return {
    reused: data[Reply.Reused]!, proof: outcomes[data[Reply.Proof]!] ?? null, iterations: visits, nodes: data[Reply.Nodes]!,
    children: options.moveOnly ? [] : readChoices(data, s.grid.cells),
    move: moveOf(data[Reply.Pick]!, s.grid.cells), selectedVisits: data[Reply.Selected]! || null,
    elapsedMs: time() - start, timedOut: !!data[Reply.TimedOut], nodeCapped: iterations < options.iterations && visits >= iterations,
  };
}

export function resolveMctsBudget(settings: Settings, limit = countLimit()) {
  const { amount, timeLimitMs } = searchBudget(settings, limit);
  return { iterations: amount, timeLimitMs };
}

export function mctsAi<S>(rule: Rule<S>): AIFactory {
  const limit = countLimit();
  const defs = [strategySetting('mcts'), ...searchSettings('模拟次数', { ...limit, type: 'int', label: '每步模拟次数',
    description: '增加次数会占用更多时间和内存。' }), ...tuning];
  return {
    id: 'mcts',
    name: 'MCTS',
    description: '模拟多种走法的后续对局，优先深入有希望的落点。',
    settings: () => defs,

    create(settings: Settings, context?: AISearchContext, rngInjected?: Rng): AIInstance {
      const { iterations, timeLimitMs } = resolveMctsBudget(settings, limit);
      const exploration = readNumber(settings, 'exploration', explorationRange.default, explorationRange.min, explorationRange.max);
      const temperature = readNumber(settings, 'temperature', TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max);
      const note = readNoteInfo(settings) ? context?.note : undefined;

      return {
        selectMove(state: unknown, player: Player): Move {
          const s = state as S;
          requireCurrent(rule, s, player);
          const result = mctsSearch(rule, s, {
            iterations, strategy: settings['strategy'],
            exploration,
            temperature,
            timeLimitMs,
            rng: rngInjected, moveOnly: true, cache: context?.cache,
          });
          if (note !== undefined) {
            note(mctsInfoText({ ...result, maxIterations: iterations, player }));
          }
          return result.move;
        },
      };
    },
  };
}
