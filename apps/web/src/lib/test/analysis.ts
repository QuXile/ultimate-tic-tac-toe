import type { RatingAnalysis, RatingCandidate } from '@uttt/core';

export function rawAnalysis(choices: RatingCandidate[], units = 0, weakUnits = 0): RatingAnalysis {
  return { choices, proved: choices.filter(c => c.exact).length, units, weakUnits, nodes: 0, elapsedMs: 0 };
}
