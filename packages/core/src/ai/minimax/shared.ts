export { other } from '../../types';

import type { Move } from '../../types';

const POS_CENTER = 30;
const POS_CORNER = 20;
const POS_EDGE = 10;

export function positionValue(cell: number, cols: number, rows: number): number {
  const row = Math.floor(cell / cols);
  const col = cell % cols;
  const extremes = (row === 0 || row === rows - 1 ? 1 : 0) + (col === 0 || col === cols - 1 ? 1 : 0);

  if (extremes === 0) return POS_CENTER;
  if (extremes === 2) return POS_CORNER;
  return POS_EDGE;
}

export function orderedBy(
  moves: readonly Move[],
  hint: Move | null,
  priority: (move: Move) => number,
): Move[] {
  const score = (m: Move) => hint && m.board === hint.board && m.cell === hint.cell ? Infinity : priority(m);
  if (moves.length > 25) {
    return moves.map(move => ({ move, rank: score(move) })).sort((a, b) => b.rank - a.rank).map(e => e.move);
  }
  // 受限时通常只有几手，算一次优先级，稳定地插到合适的位置。
  const out: Move[] = [];
  const ranks: number[] = [];
  for (const move of moves) {
    const rank = score(move);
    let at = out.length;
    while (at && ranks[at - 1]! < rank) {
      ranks[at] = ranks[at - 1]!;
      out[at] = out[at - 1]!;
      at--;
    }
    ranks[at] = rank;
    out[at] = move;
  }
  return out;
}
