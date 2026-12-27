import { moveOf, type Position } from '../../engine';
import type { Rule } from '../../rule';
import type { Move, Player, Rng } from '../../types';
import type { MinimaxSearchReport } from '../searchInfo';
import { now, Reply, search } from '../wasm';
import { requireCurrent } from '../util';
import type { MinimaxConfig } from './settings';

export function minimaxSearch<S extends Position>(
  rule: Rule<S>, state: S, player: Player, config: MinimaxConfig, rng: Rng,
  onReport?: (report: MinimaxSearchReport) => void,
): Move {
  requireCurrent(rule, state, player);
  if (rule.outcome(state, state.grid)) throw new Error('对局已结束，无法搜索。');
  const started = now();
  const maxDepth = Math.min(config.maxDepth, (state.goals.limit || state.cells.length) - state.ply);
  const data = search(state, 'minimax', maxDepth, rng, config.temperature, 0,
    config.timeLimitMs ? started + config.timeLimitMs : 0, now, config.nodeLimit, config.cache, config.strategy);
  const move = moveOf(data[Reply.Pick]!, state.grid.cells);
  onReport?.({ reused: data[Reply.Reused]!, depth: data[Reply.Visits]!, maxDepth, nodes: (data[Reply.Nodes]! >>> 0) + data[Reply.High]! * 2 ** 32,
    elapsedMs: now() - started, timedOut: data[Reply.TimedOut] === 1, nodeCapped: data[Reply.TimedOut] === 2 });
  return move;
}
