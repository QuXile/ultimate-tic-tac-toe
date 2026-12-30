import type { Position } from '../engine';
import type { Grid } from '../grid';
import type { Move } from '../types';
import { rulesKernel } from './kernel';

export function symmetricPositions(grid: Grid, board: number, cell: number): number[] {
  const { engine, output } = rulesKernel();
  return Array.from(output.subarray(0, engine.images(grid.cols, grid.rows, board, cell)));
}

export function symmetryMask(state: Position) {
  return rulesKernel(state).engine.symmetry();
}

function representatives(state: Position) {
  const { engine, output } = rulesKernel(state);
  engine.symmetry();
  return output;
}

export function representativeOf(state: Position, id: number) {
  return representatives(state)[id]!;
}

export function symmetryGroups(state: Position, grid: Grid, legal: readonly Move[]) {
  const output = representatives(state);
  const groups = new Map<number, Move[]>();
  for (const move of legal) {
    const rep = output[move.board * grid.cells + move.cell]!;
    const group = groups.get(rep);
    if (group) group.push(move);
    else groups.set(rep, [move]);
  }
  return [...groups.values()];
}
