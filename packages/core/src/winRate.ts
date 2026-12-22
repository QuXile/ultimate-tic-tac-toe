import type { FairnessTally, Outcome, Player, Rng, SimulationEstimate, WinRateBudget, WinRateEstimate } from './types';
import { pairedStreams, randomRng } from './rng';
import type { Grid } from './grid';
import type { Rule } from './rule';
import { MCTS_TUNING_DEFAULTS, growMctsTree, mctsSearch, rolloutCapOf } from './ai/mcts';

export const DEFAULT_PLAYOUTS = 10_000;
export const DEFAULT_TIME_LIMIT_MS = 350;
export const MAX_PLAYOUTS = 1_000_000;

const Z95 = 1.96;

export function worstCaseError95(playouts: number): number | null {
  if (!Number.isFinite(playouts) || playouts < 1) return null;
  return Z95 * Math.sqrt(0.25 / playouts);
}

export function budgetIsOff({ playouts, timeLimitMs, neural }: WinRateBudget): boolean {
  return !neural && !(Number.isFinite(playouts) && playouts > 0 || Number.isFinite(timeLimitMs) && timeLimitMs > 0);
}

export function ci95(p: number, n: number): number {
  if (n <= 0) return 0;
  if (p <= 0 || p >= 1) return Math.min(1, 3 / n);
  return Z95 * Math.sqrt((p * (1 - p)) / n);
}

interface EstimateOptions {
  readonly budget: WinRateBudget;
  readonly maxPlies?: number;
  readonly now?: () => number;
  readonly rng?: Rng;
}

export function decidedRate(outcome: Outcome, engine: 'mcts' | 'random' = 'mcts'): SimulationEstimate {
  const winner = outcome.kind === 'win' ? outcome.winner : null;
  const wins: [number, number] = [Number(winner === 0), Number(winner === 1)];
  const rate = { engine, wins, draws: Number(winner === null), playouts: 1, plies: 0, elapsedMs: 0, decided: true, truncated: false };
  return engine === 'random' ? rate : { ...rate, nodes: 0, q: winner === null ? [0.5, 0.5] : wins };
}

function estimate<S>(
  rule: Rule<S>, grid: Grid, state: S, options: EstimateOptions, engine: 'mcts' | 'random',
): SimulationEstimate {
  const wins: [number, number] = [0, 0];
  let draws = 0;
  let plies = 0;
  let playouts = 0;
  let nodes = 0;
  let truncated = false;
  function record(outcome: Outcome, steps: number) {
    playouts++;
    plies += steps;
    if (outcome.kind === 'win') wins[outcome.winner]++;
    else draws++;
  }

  const decided = rule.outcome(state, grid);
  if (decided) return decidedRate(decided, engine);
  const now = options.now ?? (() => performance.now());
  const start = now();
  const { budget } = options;
  if (budgetIsOff(budget)) throw new Error('请设置模拟次数或评估时限。');
  const limit = Number.isFinite(budget.playouts) && budget.playouts > 0
    ? Math.max(1, Math.floor(budget.playouts)) : Infinity;
  const timeLimitMs = Number.isFinite(budget.timeLimitMs) ? budget.timeLimitMs : 0;
  if (engine === 'mcts' && budget.movePlayouts) {
    if (!Number.isFinite(limit)) throw new Error('逐手对弈需要指定局数。');
    const source = options.rng ?? randomRng();
    const iterations = budget.movePlayouts;
    while (playouts < limit) {
      for (const rng of pairedStreams(source)) {
        if (playouts >= limit) break;
        let current = state;
        let steps = 0;
        let end: Outcome | null;
        while (!(end = rule.outcome(current, grid))) {
          const player = rule.current(current);
          const { move } = mctsSearch(rule, current, {
            grid, iterations, rng: rng[player], ...MCTS_TUNING_DEFAULTS,
          });
          current = rule.apply(current, grid, move);
          steps++;
        }
        record(end, steps);
      }
    }
    return { engine: 'duel', wins, draws, playouts, plies, elapsedMs: now() - start,
      truncated: false, decided: false, movePlayouts: iterations };
  } else if (engine === 'mcts') {
    const result = growMctsTree(rule, state, {
      grid, now, iterations: Math.min(limit, MAX_PLAYOUTS), timeLimitMs, rng: options.rng, rolloutCap: options.maxPlies,
      ...MCTS_TUNING_DEFAULTS, maxNodes: MAX_PLAYOUTS + 1,
    }, record);
    nodes = result.tree.size;
    truncated = result.timedOut;
  } else {
    const rng = options.rng ?? randomRng();
    const cap = rolloutCapOf(rule, state, grid, options.maxPlies);
    const runner = rule.fastPlayout?.(state, grid);
    while (playouts < limit) {
      if (playouts && timeLimitMs > 0 && now() - start >= timeLimitMs) {
        truncated = true;
        break;
      }
      if (runner) {
        const run = runner.runWith(rng, cap);
        record(run.outcome, run.plies);
      } else {
        let current = state;
        let steps = 0;
        while (steps < cap) {
          const legal = rule.legal(current, grid);
          if (!legal.length) break;
          current = rule.apply(current, grid, legal[rng.int(legal.length)]!);
          steps++;
        }
        record(rule.outcome(current, grid) ?? { kind: 'draw' }, steps);
      }
    }
  }
  const tally = {
    engine, wins, draws, playouts, plies, truncated,
    decided: false, elapsedMs: now() - start,
  };
  if (engine === 'random') return tally;
  return { ...tally, nodes, q: [(wins[0] + draws / 2) / playouts, (wins[1] + draws / 2) / playouts] };
}

export function estimateWinRate<S>(rule: Rule<S>, grid: Grid, state: S, options: EstimateOptions) {
  return estimate(rule, grid, state, options, 'random');
}

export function estimateWinRateMcts<S>(rule: Rule<S>, grid: Grid, state: S, options: EstimateOptions) {
  return estimate(rule, grid, state, options, 'mcts');
}

export function winRateOf(estimate: WinRateEstimate | FairnessTally, player: Player): number {
  if ('probabilities' in estimate) return estimate.probabilities[player * 2]!;
  return estimate.wins[player] / estimate.playouts;
}

export function drawRateOf(estimate: WinRateEstimate | FairnessTally): number {
  if ('probabilities' in estimate) return estimate.probabilities[1];
  return estimate.draws / estimate.playouts;
}

export function emptyTally(): FairnessTally {
  return { wins: [0, 0], draws: 0, playouts: 0, plies: 0, elapsedMs: 0 };
}

export function addTally(a: FairnessTally, b: FairnessTally): FairnessTally {
  const n = a.playouts, m = b.playouts;
  if (!n || !m) return n ? a : b;
  // 一棵搜索树或一组换边对局算一批。按样本数加权合并批间离差平方和。
  function scatter(i: number, x: number, y: number) {
    return (a.batches?.scatter[i] ?? 0) + (b.batches?.scatter[i] ?? 0)
      + (x / n - y / m) ** 2 * n * m / (n + m);
  }
  return {
    wins: [a.wins[0] + b.wins[0], a.wins[1] + b.wins[1]],
    draws: a.draws + b.draws,
    playouts: n + m,
    plies: a.plies + b.plies,
    elapsedMs: a.elapsedMs + b.elapsedMs,
    batches: {
      count: (a.batches?.count ?? 1) + (b.batches?.count ?? 1),
      scatter: [scatter(0, a.wins[0], b.wins[0]), scatter(1, a.wins[1], b.wins[1]), scatter(2, a.draws, b.draws)],
    },
  };
}

export function fairnessRates({ playouts: n, wins, draws, batches }: FairnessTally) {
  const p0 = wins[0] / (n || 1), p1 = wins[1] / (n || 1), draw = draws / (n || 1);
  function margin(p: number, i: number) {
    const independent = ci95(p, n);
    if (!batches) return independent;
    const variance = batches.scatter[i]! / (n * (batches.count - 1));
    return Math.max(independent, Z95 * Math.sqrt(variance));
  }
  const errors = [margin(p0, 0), margin(p1, 1), margin(draw, 2)] as const;
  return { p0, p1, draw, errors, halfWidth: n ? Math.max(...errors) : null };
}
