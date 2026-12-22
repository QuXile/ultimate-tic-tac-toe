import { SearchTree } from './tree';
import type { Grid } from '../grid';
import type { FastPlayoutRunner } from '../rules/playout';
import type { AIFactory, AIInstance, AISearchContext, Rule } from '../rule';
import { createRng, randomUint32 } from '../rng';
import type { Move, Outcome, Player, Rng, SettingDef, Settings } from '../types';
import {
  mctsInfoText,
  noteInfoSetting,
  readNoteInfo,
} from './searchInfo';
import {
  type BudgetSpec,
  TEMPERATURE,
  gridOf,
  readNumber,
  requireCurrent,
  searchBudget,
  searchSettings,
  softmaxSelect,
} from './util';

const COUNT_LIMIT: BudgetSpec = { key: 'iterations', default: 50_000, min: 1, max: 4_000_000 };

const explorationRange = { key: 'exploration', default: 0.56, min: 0, max: 5 };
export const MCTS_TUNING_DEFAULTS = { exploration: explorationRange.default, temperature: TEMPERATURE.default };

export const MCTS_SETTINGS: readonly SettingDef[] = [
  ...searchSettings(COUNT_LIMIT, '每步模拟次数', '模拟次数', '增加次数会占用更多时间和内存。'),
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
  readonly iterations: number;
  readonly exploration: number;
  readonly temperature: number;
  readonly timeLimitMs?: number | null;
  readonly maxNodes?: number;
  readonly rolloutCap?: number;
  readonly rng?: Rng;
  readonly grid?: Grid;
  readonly now?: () => number;
}

export function rolloutCapOf<S>(rule: Rule<S>, state: S, grid: Grid, explicit?: number): number {
  return Math.max(1, explicit ?? rule.maxMoves?.(state, grid) ?? grid.boards * grid.cells);
}

// 没有位图实现的规则按同样的候选次序重放。
function expandFrom<S>(rule: Rule<S>, grid: Grid, root: S) {
  return (rng: Rng, cap: number, path: readonly Move[], choice: Move | number) => {
    let state = root;
    for (const m of path) state = rule.apply(state, grid, m);
    const move = typeof choice === 'number' ? rule.legal(state, grid)[choice]! : choice;
    state = rule.apply(state, grid, move);
    let legal = rule.legal(state, grid);
    const replies = legal.length;
    let plies = 0;
    while (legal.length && plies < cap) {
      state = rule.apply(state, grid, legal[rng.int(legal.length)]!);
      legal = rule.legal(state, grid);
      plies++;
    }
    const outcome: Outcome = rule.outcome(state, grid) ?? { kind: 'draw' };
    return { move, replies, outcome, plies, proven: !replies };
  };
}

// 只重放确定的两手。cap=0 不抽样，仍然按规则处理封锁、跨宫计分和同分判定。
function tacticalMoves(moves: Move[], expand: FastPlayoutRunner['expand'], player: Player, rng: Rng): Move[] {
  const wins: Move[] = [];
  const safe: Move[] = [];
  for (const move of moves) {
    const { replies, outcome, losesNext } = expand(rng, 0, [], move);
    if (!replies && outcome.kind === 'win') {
      if (outcome.winner === player) wins.push(move);
      continue;
    }
    if (wins.length || losesNext) continue;
    if (losesNext === false) { safe.push(move); continue; }
    const path = [move];
    let loses = false;
    for (let i = 0; i < replies; i++) {
      const reply = expand(rng, 0, path, i);
      if (!reply.replies && reply.outcome.kind === 'win' && reply.outcome.winner !== player) {
        loses = true;
        break;
      }
    }
    if (!loses) safe.push(move);
  }
  return wins.length ? wins : safe.length ? safe : moves;
}

export function growMctsTree<S>(
  rule: Rule<S>, state: S, options: MctsOptions, record?: (outcome: Outcome, plies: number) => void,
) {
  const grid = options.grid ?? gridOf(state);
  const now = options.now ?? (() => performance.now());
  const rng = options.rng ?? createRng(randomUint32());
  const maxNodes = Math.max(2, options.maxNodes ?? COUNT_LIMIT.max + 1);
  const cap = rolloutCapOf(rule, state, grid, options.rolloutCap);
  if (rule.outcome(state, grid) !== null) throw new Error('对局已结束，无法搜索');
  const legal = rule.legal(state, grid);
  if (!legal.length) throw new Error('无合法走法，无法搜索');
  const startedAt = now();
  const limit = options.timeLimitMs ?? 0;
  const checkMask = limit < 20 ? 0 : grid.cells > 15 ? 7 : 31;
  const player = rule.current(state);
  const ply = rule.movesPlayed?.(state, grid) ?? Infinity;
  const groups = ply < 3
    ? rule.symmetryGroups?.(state, grid, legal) : undefined;
  const candidates = groups?.length ? groups.map(group => group[0]!) : [...legal];
  const engine = rule.fastPlayout?.(state, grid);
  const expand: FastPlayoutRunner['expand'] = engine?.expand ?? expandFrom(rule, grid, state);
  const moves = ply && candidates.length > 1 && engine?.canEndInTwo !== false
    ? tacticalMoves(candidates, expand, player, rng) : candidates;
  // 限时选着只剩一种应法时无需耗尽预算。胜率估算和定量实验仍按原计划抽样。
  const solve = !record;
  const scoring = solve && engine?.scoring;
  const coefficient = scoring ? options.exploration * 0.65 : options.exploration;
  const iterations = solve && limit > 0 && moves.length === 1 ? 1 : Math.max(0, Math.floor(options.iterations));
  for (let i = moves.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [moves[i], moves[j]] = [moves[j]!, moves[i]!];
  }
  const tree = new SearchTree(moves.length, Math.min(iterations + 1, maxNodes));
  const path: Move[] = [];
  const trail: number[] = [];
  let timedOut = false;
  let nodeCapped = false;
  while (!tree.proof && tree.visits < iterations) {
    if (limit > 0 && tree.visits && !(tree.visits & checkMask) && now() - startedAt >= limit) {
      timedOut = true;
      break;
    }
    if (tree.size >= maxNodes) {
      nodeCapped = true;
      break;
    }
    // 快速评估统计所有模拟的胜负。样本少时减少探索，避免冷门走法淹没主要变化。
    const exploration = solve ? coefficient
      : Math.min(options.exploration, Math.max(0.35, Math.sqrt(tree.visits / 16_384)));
    const { id, proof, index } = tree.descend(path, trail, exploration, solve);
    let outcome = proof;
    let plies = 0;
    let margin: number | undefined;
    if (!outcome) {
      const run = expand(rng, cap, path, id === 0 ? moves[index]! : index);
      plies = run.plies;
      outcome = run.outcome;
      const proven = !run.replies || solve && run.proven;
      if (scoring && !proven) margin = run.margin;
      const prior = !id && engine?.prior ? 4 * engine.prior(run.move) : run.prior ?? 0;
      trail.push(tree.add(id, run.move, run.replies, proven ? outcome : null, proven ? 0 : prior));
      if (solve && proven) tree.prove(trail, player, outcome);
    }
    record?.(outcome, plies + trail.length);
    // 积分选着兼顾终局分差。已证明的结局和胜率统计只看实际胜负。
    const reward = outcome.kind === 'win' ? Number(outcome.winner === player) : 0.5;
    tree.update(trail, margin === undefined ? reward : 0.6 * reward + 0.2 + Math.max(-6, Math.min(6, margin)) / 30);
  }

  return { tree, moves, player, groups, rng, elapsedMs: now() - startedAt, timedOut, nodeCapped };
}

export function mctsSearch<S>(rule: Rule<S>, state: S, options: MctsOptions) {
  const { tree, moves, player, groups, rng, elapsedMs, timedOut, nodeCapped } = growMctsTree(rule, state, options);
  const children = tree.choices();
  const stats = { children, proof: tree.proof, iterations: tree.visits, nodes: tree.size, elapsedMs, timedOut, nodeCapped };
  if (!children.length) return { ...stats, move: moves[rng.int(moves.length)]!, selectedVisits: null };
  const proven = children.find(child => child.outcome?.kind === 'win' && child.outcome.winner === player);
  const remaining = children.filter(child => child.outcome?.kind !== 'win');
  const pool = remaining.length ? remaining : children;
  const ranks = pool.map(({ visits, value }) => visits + 0.5 * value / (visits + Math.abs(value)));
  let best = proven ?? softmaxSelect(pool, options.temperature > 0 ? ranks.map(Math.log) : ranks, options.temperature, rng);
  if (!best.outcome && best.value < 0.5 * best.visits) {
    best = pool.find(child => child.outcome?.kind === 'draw') ?? best;
  }
  const orbit = groups?.find(([m]) => m?.board === best.move.board && m.cell === best.move.cell);
  const move = orbit && orbit.length > 1 ? orbit[rng.int(orbit.length)]! : best.move;
  return { ...stats, move, selectedVisits: best.visits };
}

export function resolveMctsBudget(settings: Settings) {
  const { amount, timeLimitMs } = searchBudget(settings, COUNT_LIMIT);
  return { iterations: amount, timeLimitMs };
}

export function mctsAi<S>(rule: Rule<S>, opts: { readonly description?: string } = {}): AIFactory {
  return {
    id: 'mcts',
    name: 'MCTS',
    description: opts.description ?? '模拟多种走法的后续对局，优先深入有希望的落点。',
    settings: () => MCTS_SETTINGS,

    create(settings: Settings, context?: AISearchContext, rngInjected?: Rng): AIInstance {
      const { iterations, timeLimitMs } = resolveMctsBudget(settings);
      const exploration = readNumber(settings, 'exploration', explorationRange.default, explorationRange.min, explorationRange.max);
      const temperature = readNumber(settings, 'temperature', TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max);
      const note = readNoteInfo(settings) ? context?.note : undefined;

      return {
        selectMove(state: unknown, player: Player): Move {
          const s = state as S;
          requireCurrent(rule, s, player);
          const result = mctsSearch(rule, s, {
            iterations,
            exploration,
            temperature,
            timeLimitMs,
            rng: rngInjected,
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
