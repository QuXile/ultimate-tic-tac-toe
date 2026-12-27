import { MAX_CELLS, MAX_MOVES, MOVE_BY_CODE } from './grid/marks';
import { restrictions } from './mechanics/access';
import type { Position } from './mechanics/access';
import { METRIC_KEYS } from './mechanics/goals';
import type { Move, Outcome } from './types';

export type { Position };

export function compile(binary: string) {
  const raw = atob(binary);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) data[i] = raw.charCodeAt(i);
  return new WebAssembly.Module(data);
}

// 对应 native/game.hpp 的 Request。网页和原生程序只交换根局面。
export const enum Field {
  Ply = 22, Side, Next, OpenX, OpenO, Last, Outcome, X, O, LocalX, LocalO, CrossX, CrossO,
  Job, Work, Seed, Cap, Strategy,
}
const ROUTES = Field.Strategy + 1;
export const OWNERS = ROUTES + MAX_CELLS;
const OPENING = OWNERS + MAX_CELLS;
export const MARKS = OPENING + MAX_CELLS;
export const REQUEST_WORDS = MARKS + MAX_MOVES;

const owner = { first: 0, last: 1, lead: 2, cancel: 3, none: 4 };
const fallback = { first: 1, second: 2, draw: 3 };

export function writeOpening(input: Int32Array, n: number, moves: readonly Move[] | null) {
  input.fill(moves ? 0 : (1 << n) - 1, OPENING, OPENING + n);
  if (moves) for (const m of moves) input[OPENING + m.board]! |= 1 << m.cell;
}

export function writePosition(input: Int32Array, s: Position) {
  const { cols, rows, k, cells: n } = s.grid;
  const g = s.goals;
  input[0] = cols;
  input[1] = rows;
  input[2] = k;
  input[3] = restrictions[s.ban[0]][0];
  input[4] = restrictions[s.ban[1]][0];
  input[5] = +(s.unavailable === 'end');
  input[6] = owner[g.ownership];
  input[7] = g.macroK;
  input[8] = g.crossK;
  input[9] = +g.winMacro;
  input[10] = g.target;
  input[11] = g.goalScore;
  input[12] = g.goalLocal;
  input[13] = g.goalCross;
  input[14] = g.limit;
  input[15] = +g.allOwned;
  input[16] = g.ranking.reduceRight((n, k) => (n << 4) + METRIC_KEYS.indexOf(k) + 1, 0);
  input[17] = fallback[g.fallback];
  input[18] = g.localWeight;
  input[19] = g.crossWeight;
  input[20] = g.boardWeight;
  input[21] = g.macroWeight;
  input[Field.Ply] = s.ply;
  input[Field.Side] = s.current;
  input[Field.Next] = s.nextBoard ?? n;
  input[Field.OpenX] = s.open[0];
  input[Field.OpenO] = s.open[1];
  input[Field.Last] = s.lastClaim ?? -1;
  input[Field.Outcome] = s.settled?.kind === 'win' ? s.settled.winner + 1 : s.settled ? 3 : 0;
  input[Field.X] = s.scores[0];
  input[Field.O] = s.scores[1];
  input[Field.LocalX] = s.local[0];
  input[Field.LocalO] = s.local[1];
  input[Field.CrossX] = s.spanning[0];
  input[Field.CrossO] = s.spanning[1];
  input.set(s.routes, ROUTES);
  for (let i = 0; i < n; ++i) input[OWNERS + i] = (s.owners[i] ?? -1) + 1;
  if (!s.ply) writeOpening(input, n, s.opening);
  input.set(s.cells, MARKS);
}

export function moveOf(m: number, n: number) {
  return MOVE_BY_CODE[Math.floor(m / n) * MAX_CELLS + m % n]!;
}

export const outcomes: readonly (Outcome | null)[] = [
  null, { kind: 'win', winner: 0 }, { kind: 'win', winner: 1 }, { kind: 'draw' },
];
