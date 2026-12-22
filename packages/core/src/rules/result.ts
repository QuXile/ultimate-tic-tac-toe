import type { Outcome, Player } from '../types';

export function finish(winner: number, scores: readonly [number, number] | undefined, lastClaim: Player | null): Outcome {
  if (winner >= 0) return { kind: 'win', winner: winner === 0 ? 0 : 1 };
  if (scores && scores[0] !== scores[1]) return { kind: 'win', winner: scores[0] > scores[1] ? 0 : 1 };
  if (lastClaim !== null) return { kind: 'win', winner: lastClaim === 0 ? 1 : 0 };
  return { kind: 'draw' };
}

export const TIE_BREAK_MODES = ['moves', 'first', 'second', 'none'] as const;
export type TieBreak = (typeof TIE_BREAK_MODES)[number];

export function rankOf(
  scores: readonly [number, number],
  moveCounts: readonly [number, number],
  tieBreak: TieBreak,
): Outcome {
  const [s0, s1] = scores;
  if (s0 !== s1) return { kind: 'win', winner: s0 > s1 ? 0 : 1 };
  if (tieBreak === 'first') return { kind: 'win', winner: 0 };
  if (tieBreak === 'second') return { kind: 'win', winner: 1 };
  if (tieBreak === 'none') return { kind: 'draw' };

  const [m0, m1] = moveCounts;
  if (m0 !== m1) return { kind: 'win', winner: m0 < m1 ? 0 : 1 };
  return { kind: 'draw' };
}
