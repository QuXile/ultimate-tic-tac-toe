import { type Grid } from '../../grid';
import type { Tactics } from './tactics';
import type { Move, Player } from '../../types';
import type { StandardState } from '../../rules';
import { orderedBy, other } from './shared';

const PRIORITY_WIN_MATCH = 10_000; // T1 赢下整局
const PRIORITY_BLOCK_LINE = 5_000; // T2 挡住对手的成线手
const PRIORITY_TAKE_BOARD = 2_000; // T3 赢下一宫
const PRIORITY_SEND_DEAD = 200; // T5 把对手送进进不去的宫（**符号按 lockRoute 分**）
const PRIORITY_KEEP_BOARD = -300; // T6 别白送对手一宫
const PRIORITY_NOT_OPEN_LINE = -600; // T7 别让对手立刻成线

function movePriority(
  state: StandardState,
  tactics: Tactics,
  move: Move,
  me: Player,
  blockSet: number,
  victory: number,
): number {
  const opp = other(me);
  let priority = 0;

  const completes = state.owners[move.board] === null && (tactics.wins[me][move.board]! & (1 << move.cell));
  if (completes && (victory & (1 << move.board))) return PRIORITY_WIN_MATCH;
  if (blockSet & (1 << move.board)) priority += PRIORITY_BLOCK_LINE;
  if (completes) priority += PRIORITY_TAKE_BOARD;

  const target = state.routes[move.cell]!;
  const targetPlayable = tactics.playable & (1 << target);
  if (!targetPlayable) {
    priority += state.lockRoute === 'free' ? -PRIORITY_SEND_DEAD : PRIORITY_SEND_DEAD;
  }

  if (targetPlayable && state.owners[target] === null && tactics.wins[opp][target]) priority += PRIORITY_KEEP_BOARD;
  if (blockSet & (1 << target)) priority += PRIORITY_NOT_OPEN_LINE;

  priority += tactics.position[move.cell]!;

  return priority;
}

export function orderStandardMoves(
  state: StandardState,
  _grid: Grid,
  me: Player,
  moves: readonly Move[],
  hint: Move | null,
  tactics: Tactics,
): Move[] {

  const blockSet = tactics.macroWins(other(me), state.target);
  const victory = tactics.macroWins(me, state.target);
  return orderedBy(moves, hint, move => movePriority(state, tactics, move, me, blockSet, victory));
}
