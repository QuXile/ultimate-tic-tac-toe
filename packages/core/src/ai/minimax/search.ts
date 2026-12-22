import type { Rule } from '../../rule';
import type { ScoringState } from '../../rules';
import type { Move, Player, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { evaluate, scoreDelta } from './eval';
import { search } from './negamax';
import { orderMoves } from './order';
import type { MinimaxConfig } from './settings';

export function minimaxSearch(
  rule: Rule<ScoringState>,
  state: ScoringState,
  player: Player,
  config: MinimaxConfig,
  rng: Rng,
  onReport?: (report: MinimaxSearchReport) => void,
): Move {
  return search(rule, state, player, config, rng, {
    order: orderMoves,
    initial: () => evaluate(state, player),
    advance: (s, move, p, score) => score + scoreDelta(s, move, p),
    base: () => 0,
  }, onReport);
}
