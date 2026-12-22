import type { Rule } from '../../rule';
import type { ScoringState, StandardState } from '../../rules';
import type { Move, Player, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { requireCurrent } from '../util';
import { evaluate } from './eval';
import { deepen, MATE, now, visit } from './iteration';
import { MoveOrder } from './order';
import { Frame, Position } from './position';
import type { MinimaxConfig } from './settings';
import { TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER } from './tt';

export function minimaxSearch<S extends ScoringState | StandardState>(
  rule: Rule<S>, state: S, player: Player, config: MinimaxConfig, rng: Rng,
  onReport?: (report: MinimaxSearchReport) => void,
): Move {
  requireCurrent(rule, state, player);
  const { grid } = state;
  if (rule.outcome(state, grid)) throw new Error('对局已结束，无法搜索');
  const ctx = {
    startedAt: now(), timeLimitMs: config.timeLimitMs, nodes: 0, timedOut: false,
    checkMask: config.timeLimitMs < 20 ? 15 : grid.cells > 15 ? 63 : 255,
  };
  const pos = new Position(state);
  const order = new MoveOrder(pos);
  const root = pos.root;
  const moves = order.moves(root, config.maxDepth, undefined, rule.legal(state, grid));
  const maxDepth = config.timeLimitMs && moves.length === 1 ? 1 :
    Math.min(config.maxDepth, state.cells.length - root.ply);
  const tt = config.tt ?? new TranspositionTable(maxDepth);
  const frames = [root];

  function probe(f: Frame, move: Move, depth: number, alpha: number, beta: number, scout: boolean) {
    const child = frames[f.ply - root.ply + 1] ??= new Frame();
    pos.play(f, move, child, depth === 1);
    // 首选走法用全窗口。其余先验证能否超过当前最佳值，必要时再查精确分数。
    const upper = scout && depth > 1 ? Math.min(beta, alpha + 1) : beta;
    let score = -negamax(child, depth - 1, -upper, -alpha);
    if (upper < beta && score > alpha && score < beta && !ctx.timedOut) {
      score = -negamax(child, depth - 1, -beta, -alpha);
    }
    pos.undo(f, move);
    return score;
  }

  function negamax(f: Frame, depth: number, lower: number, beta: number): number {
    if (!visit(ctx)) return 0;
    if (f.result !== null) return f.result;
    if (!depth) return evaluate(f, pos.scoring, pos.end);
    const limit = MATE - f.ply - 1;
    if (limit <= lower) return limit;
    if (-limit >= beta) return -limit;
    if (f.goals[f.current] & f.threats[f.current] & (f.nextBoard === null ? f.open : 1 << f.nextBoard)) return limit;

    const { key, verify } = f;
    const known = tt.get(key, verify);
    if (known && known.depth >= depth &&
        (known.flag === TT_EXACT || (known.flag === TT_LOWER ? known.score >= beta : known.score <= lower))) {
      return known.score;
    }
    const legal = order.moves(f, depth, known?.move);
    let alpha = lower;
    let best = -Infinity;
    let pick = legal[0]!;
    for (let i = 0; i < legal.length; i++) {
      const move = legal[i]!;
      const value = probe(f, move, depth, alpha, beta, i > 0);
      if (ctx.timedOut) return 0;
      if (value > best) {
        best = value;
        pick = move;
      }
      if (value >= beta) {
        if (depth > 1) order.cutoff(f, move, depth);
        break;
      }
      if (value > alpha) alpha = value;
    }
    const flag = best >= beta ? TT_LOWER : best > lower ? TT_EXACT : TT_UPPER;
    tt.set(key, verify, depth, best, flag, pick);
    return best;
  }

  return deepen(ctx, config, maxDepth, moves,
    (move, d, lower) => probe(root, move, d, lower, Infinity, lower !== -Infinity), rng, onReport);
}
