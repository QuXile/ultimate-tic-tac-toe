import { boardLineCursor, flatLineTable, linePeers } from '../../grid';
import type { ScoringState } from '../../rules';
import type { Move, Player } from '../../types';

// 以还差几格成线为下标。已完成的一条计 100，冲突线没有后续分值。
const lineValue = [100, 35, 10, 3, 1];

function points(mine: number, theirs: number, k: number): number {
  if (mine && theirs) return 0;
  const count = mine + theirs;
  const value = count ? lineValue[k - count]! : 0;
  return mine ? value : -value;
}

export function evaluate({ grid, cells, crossLines }: ScoringState, me: Player): number {
  const { starts, slots } = crossLines ? flatLineTable(grid) : boardLineCursor(grid);
  let score = 0;
  for (let b = 0; b < (crossLines ? 1 : grid.boards); b++) {
    const base = b * grid.cells;
    for (let n = 0; n < starts.length - 1; n++) {
      let x = 0;
      let o = 0;
      for (let i = starts[n]!; i < starts[n + 1]!; i++) {
        const mark = cells[base + slots[i]!];
        if (mark === 1) x++;
        if (mark === 2) o++;
      }
      score += points(x, o, grid.k);
    }
  }
  return me === 0 ? score : -score;
}

export function scoreDelta(
  { grid, cells, crossLines }: ScoringState, move: Move, me: Player,
): number {
  const { k } = grid;
  const { starts, slots } = linePeers(grid, crossLines);
  const base = crossLines ? 0 : move.board * grid.cells;
  const at = crossLines ? move.board * grid.cells + move.cell : move.cell;
  let delta = 0;
  for (let i = starts[at]!; i < starts[at + 1]!; i += k - 1) {
    let mine = 0;
    let theirs = 0;
    for (let j = i; j < i + k - 1; j++) {
      const mark = cells[base + slots[j]!];
      if (mark === me + 1) mine++;
      else if (mark) theirs++;
    }
    delta += points(mine + 1, theirs, k) - points(mine, theirs, k);
  }
  return delta;
}
