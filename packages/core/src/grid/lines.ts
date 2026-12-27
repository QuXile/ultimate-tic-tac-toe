import type { FlatLine, GridLine, Player } from '../types';
import type { Position } from '../engine';
import type { Grid } from './geometry';
import { flatIndex, gridKey } from './geometry';
import { rulesKernel } from '../mechanics/kernel';
import { moveOf } from '../engine';

type Line = readonly number[];
const boards: Line[][] = [];
const flat: Int32Array[] = [];

export function linesOf({ cols, rows, k }: Grid) {
  const key = gridKey(cols, rows, k);
  if (boards[key]) return boards[key];
  const { engine, output } = rulesKernel();
  const length = engine.lines(cols, rows, k, 0);
  return boards[key] = Array.from({ length }, (_, i) => Array.from(output.subarray(i * k, i * k + k)));
}

export function flatLineTable({ cols, rows, k }: Grid) {
  const key = gridKey(cols, rows, k);
  if (flat[key]) return flat[key];
  const { engine, output } = rulesKernel();
  return flat[key] = output.slice(0, engine.lines(cols, rows, k, 1) * k);
}

export function completedLines(s: Position) {
  const { engine, output } = rulesKernel(s);
  const length = engine.connections();
  const lines: GridLine[] = [], flatLines: FlatLine[] = [];
  for (let i = 0; i < length; i += 3) {
    const a = moveOf(output[i]!, s.grid.cells), b = moveOf(output[i + 1]!, s.grid.cells);
    const player = output[i + 2] as Player;
    if (a.board !== b.board) flatLines.push({ from: flatIndex(s.grid, a.board, a.cell), to: flatIndex(s.grid, b.board, b.cell), player });
    else if (s.goals.localWeight || s.goals.goalLocal || s.goals.ranking.includes('local')) lines.push({ board: a.board, from: a.cell, to: b.cell, player });
  }
  return { lines, flatLines };
}
