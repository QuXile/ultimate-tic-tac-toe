import type { Rule } from '../../rule';
import type { StandardState } from '../../rules';
import type { Move, Player, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { search } from './negamax';
import type { MinimaxConfig } from './settings';
import { standardEvaluate } from './standard-eval';
import { orderStandardMoves } from './standard-order';

export function standardSearch(
  rule: Rule<StandardState>,
  state: StandardState,
  player: Player,
  config: MinimaxConfig,
  rng: Rng,
  onReport?: (report: MinimaxSearchReport) => void,
): Move {
  const { grid } = state;
  return search(rule, state, player, config, rng, {
    order: orderStandardMoves,
    initial: tactics => tactics.totalPotential(state, player),
    advance: (s, move, p, score, tactics) => score + tactics.potential(s, move, p),
    base: (s, p) => standardEvaluate(s, grid, p),
  }, onReport);
}
