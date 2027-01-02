import { searchSetting } from './strategy';
import { now, readChoices, Reply, search } from './wasm';
import { moveOf, outcomes, type Position } from '../engine';
import type { AIFactory, AIInstance, AISearchContext, Rule } from '../rule';
import type { Move, Player, Rng, SettingDef, Settings } from '../types';
import { mctsInfoText, noteInfoSetting, readNoteInfo } from './searchInfo';
import { type BudgetSpec, NORMAL, STRONGEST, TEMPERATURE, readNumber, requireCurrent, searchBudget, searchSettings } from './util';

export function mctsTreeBytes(nodes: number) { return nodes * 16; }

const iterationLimit: BudgetSpec = { key: 'iterations', default: NORMAL.iterations, min: 1, max: STRONGEST.iterations };
const explorationRange = { key: 'exploration', default: 0.56, min: 0, max: 5 };
export const MCTS_TUNING_DEFAULTS = { exploration: explorationRange.default, temperature: TEMPERATURE.default };

const tuning: readonly SettingDef[] = [
  {
    ...explorationRange,
    label: '探索系数',
    type: 'float',
    description: '值越大，越常尝试访问较少的走法。设为 0 时遍历后只看得分。',
  },
  {
    ...TEMPERATURE,
    description: '0 选访问最多的格，1 按访问占比抽取。越大越随机。',
  },
  noteInfoSetting('逐手记录模拟次数、用时和实着占比。'),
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

export function mctsSearch(rule: Rule, s: Position, options: MctsOptions) {
  if (rule.outcome(s, s.grid)) throw new Error('对局已结束，无法搜索。');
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

export function resolveMctsBudget(settings: Settings) {
  const { amount, timeLimitMs } = searchBudget(settings, iterationLimit);
  return { iterations: amount, timeLimitMs };
}

export function mctsAi(rule: Rule): AIFactory {
  const defs = [searchSetting(), ...searchSettings('模拟次数', { ...iterationLimit, type: 'int', label: '每步模拟次数' }), ...tuning];
  return {
    id: 'mcts',
    name: 'MCTS',
    description: '模拟后续对局，优先搜索高分走法。',
    settings: () => defs,

    create(settings: Settings, context?: AISearchContext, rngInjected?: Rng): AIInstance {
      const { iterations, timeLimitMs } = resolveMctsBudget(settings);
      const exploration = readNumber(settings, 'exploration', explorationRange.default, explorationRange.min, explorationRange.max);
      const temperature = readNumber(settings, 'temperature', TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max);
      const note = readNoteInfo(settings) ? context?.note : undefined;

      return {
        selectMove(s: Position, player: Player): Move {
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
