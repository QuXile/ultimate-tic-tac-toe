import { MAX_MOVES } from '../../grid';
import type { Move, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { softmaxSelect } from '../util';
import type { MinimaxConfig } from './settings';

export const MATE = 1_000_000;

interface Progress {
  readonly startedAt: number;
  readonly timeLimitMs: number;
  readonly checkMask: number;
  nodes: number;
  timedOut: boolean;
}

export const now = (): number => performance.now();

export function visit(ctx: Progress): boolean {
  if (ctx.timedOut) return false;
  ctx.nodes++;
  if (ctx.timeLimitMs > 0 && !(ctx.nodes & ctx.checkMask)) {
    ctx.timedOut = now() - ctx.startedAt >= ctx.timeLimitMs;
  }
  return !ctx.timedOut;
}

interface Candidate {
  readonly move: Move;
  readonly score: number;
}

export function deepen(
  ctx: Progress,
  config: MinimaxConfig,
  maxDepth: number,
  initial: readonly Move[],
  scoreAt: (move: Move, depth: number, lower: number) => number,
  rng: Rng,
  onReport?: (report: MinimaxSearchReport) => void,
): Move {
  let ordered = initial;
  let completed: Candidate[] = [];
  let completedDepth = 0;
  let best = ordered[0]!;
  // 温度非零时保留仍有可观选中概率的候选。
  const margin = config.temperature === 0 ? 0 : 1 + Math.ceil(40 * config.temperature);
  for (let depth = Math.min(2, maxDepth); depth <= maxDepth; depth++) {
    if (ctx.timeLimitMs > 0 && now() - ctx.startedAt >= ctx.timeLimitMs) {
      ctx.timedOut = true;
      break;
    }
    const scores: Candidate[] = [];
    let lower = -Infinity;
    for (const move of ordered) {
      const score = scoreAt(move, depth, lower);
      if (score - margin > lower) lower = score - margin;
      if (ctx.timedOut) break;
      scores.push({ move, score });
    }
    if (ctx.timedOut) break;
    completed = scores;
    completedDepth = depth;
    ordered = [...scores].sort((a, b) => b.score - a.score).map(entry => entry.move);
    best = ordered[0]!;
    if (Math.abs(lower + margin) >= MATE - MAX_MOVES) break;
  }
  if (config.temperature > 0 && completed.length > 0) {
    best = softmaxSelect(completed.map(e => e.move), completed.map(e => e.score), config.temperature, rng);
  }
  onReport?.({
    depth: completedDepth,
    maxDepth,
    nodes: ctx.nodes,
    elapsedMs: now() - ctx.startedAt,
    timedOut: ctx.timedOut,
  });
  return best;
}
