import type { Grid } from '../../grid';
import { quotientMoves, symmetryMask } from '../../mechanics';
import type { Rule } from '../../rule';
import type { ScoringState, StandardState } from '../../rules';
import type { Move, Player, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { deepen, now, MATE, visit } from './iteration';
import type { MinimaxConfig } from './settings';
import { Tactics } from './tactics';
import { hashState, hashAfterMove, TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER, type StateHash } from './tt';

interface Evaluation<S> {
  order(state: S, grid: Grid, player: Player, moves: readonly Move[], hint: Move | null, tactics: Tactics): Move[];
  initial(tactics: Tactics): number;
  advance(state: S, move: Move, player: Player, score: number, tactics: Tactics): number;
  base(state: S, player: Player): number;
}

export function search<S extends ScoringState | StandardState>(
  rule: Rule<S>, state: S, player: Player, config: MinimaxConfig, rng: Rng,
  model: Evaluation<S>, onReport?: (report: MinimaxSearchReport) => void,
): Move {
  const { grid } = state;
  if (rule.outcome(state, grid)) throw new Error('对局已结束，无法搜索');
  const plies = rule.movesPlayed!(state, grid);
  const depth = Math.min(config.maxDepth, state.cells.length - plies);
  const ctx = {
    startedAt: now(), timeLimitMs: config.timeLimitMs, nodes: 0, timedOut: false,
    checkMask: config.timeLimitMs < 20 ? 15 : grid.cells > 15 ? 63 : 255,
    tt: config.tt ?? new TranspositionTable(depth),
  };
  const tactics = new Tactics(state, grid);

  function ordered(s: S, legal: readonly Move[], level: number, hint: Move | null) {
    const moves = plies + level < 3 ? quotientMoves(grid, legal, symmetryMask(grid, s, plies + level)) : legal;
    return model.order(s, grid, s.current, moves, hint, tactics);
  }

  function leaf(s: S, level: number, score: number) {
    const outcome = rule.outcome(s, grid);
    if (!outcome) return model.base(s, s.current) + score;
    if (outcome.kind !== 'win') return 0;
    const points = MATE - plies - level;
    return outcome.winner === s.current ? points : -points;
  }

  function negamax(s: S, depth: number, level: number, lower: number, beta: number,
    hash: StateHash, currentScore: number): number {
    if (!visit(ctx)) return 0;
    const { key, verify } = hash;
    const known = ctx.tt.get(key, verify);
    if (known && known.depth >= depth) {
      if (known.flag === TT_EXACT || (known.flag === TT_LOWER ? known.score >= beta : known.score <= lower)) {
        return known.score;
      }
    }

    const legal = depth ? rule.legal(s, grid) : [];
    if (!legal.length) return leaf(s, level, currentScore);

    const moves = depth === 1 ? legal : ordered(s, legal, level, known?.move ?? null);
    let alpha = lower;
    let best = -Infinity;
    let bestMove: Move | null = null;
    let base: number | undefined;
    for (const move of moves) {
      const updated = model.advance(s, move, s.current, currentScore, tactics);
      let value: number;
      // 不改变宫的归属、封锁或终局时，末层只算受这一格影响的线。
      if (depth === 1 && tactics.stableAfter(s, move, s.current)) {
        if (!visit(ctx)) return 0;
        base ??= model.base(s, s.current);
        value = base + updated;
      } else {
        const child = rule.apply(s, grid, move);
        if (depth === 1) {
          if (!visit(ctx)) return 0;
          value = -leaf(child, level + 1, -updated);
        } else {
          const next = hashAfterMove(hash, s, child, move);
          tactics.toggle(child, move, s.current);
          value = -negamax(child, depth - 1, level + 1, -beta, -alpha, next, -updated);
          tactics.toggle(s, move, s.current);
          if (ctx.timedOut) return 0;
        }
      }
      if (value > best) {
        best = value;
        bestMove = move;
      }
      if (value >= beta) break;
      if (value > alpha) alpha = value;
    }
    const flag = best >= beta ? TT_LOWER : best > lower ? TT_EXACT : TT_UPPER;
    ctx.tt.set(key, verify, depth, best, flag, bestMove!);
    return best;
  }

  const initial = model.initial(tactics);
  const root = hashState(state);
  const moves = ordered(state, rule.legal(state, grid), 0, null);
  const searchDepth = config.timeLimitMs && moves.length === 1 ? 1 : depth;
  return deepen(ctx, config, searchDepth, moves, (move, d, lower) => {
    const child = rule.apply(state, grid, move);
    const hash = hashAfterMove(root, state, child, move);
    const updated = model.advance(state, move, player, initial, tactics);
    tactics.toggle(child, move, player);
    const score = -negamax(child, d - 1, 1, -Infinity, -lower, hash, -updated);
    tactics.toggle(state, move, player);
    return score;
  }, rng, onReport);
}
