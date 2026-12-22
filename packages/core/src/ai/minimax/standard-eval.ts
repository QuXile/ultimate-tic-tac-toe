import { linesOf } from '../../grid';
import type { BoardId, Grid } from '../../grid';
import { playableAt } from '../../mechanics';
import type { Player } from '../../types';
import type { StandardState } from '../../rules';
import { other } from './shared';

function macroScore(
  state: StandardState,
  grid: Grid,
  me: Player,
): number {
  let total = 0;
  for (const line of linesOf(grid)) {
    let mine = 0;
    let theirs = 0;
    for (let i = 0; i < line.length; i++) {
      const owner = state.owners[line[i]!];
      if (owner === me) mine++;
      else if (owner !== null) theirs++;
    }
    const delta = mine - theirs;
    if (delta === 0 || (mine && theirs)) continue;
    for (let i = 0; i < line.length; i++) {
      const board = line[i]! as BoardId;
      if (state.owners[board] === null && playableAt(state, grid, board)) {
        total += delta * Math.abs(delta);
        break;
      }
    }
  }
  return total * 40;
}

export function standardEvaluate(
  state: StandardState,
  grid: Grid,
  me: Player,
): number {
  const theirs = other(me);

  let owned = 0;
  let anyOwner = false;
  for (let b = 0; b < grid.boards; b++) {
    const owner = state.owners[b] ?? null;
    if (owner !== null) anyOwner = true;
    if (owner === me) owned++;
    else if (owner === theirs) owned--;
  }

  if (!anyOwner) return 0;
  return owned * 100 + (state.target ? 0 : macroScore(state, grid, me));
}
