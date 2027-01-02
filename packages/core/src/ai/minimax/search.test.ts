import { expect, it } from 'vitest';
import { evaluateLeaf } from '../wasm';
import { createRng } from '../../rng';
import type { Position } from '../../engine';
import { gameRule as rule } from '../../rules';
import { preset } from '../../test/game';
import { minimaxSearch } from './search';

it('四种专项估值下，剪枝与逐局面穷举选出的着法同分', () => {
  const maxDepth = 3, rng = createRng(90123);
  for (const id of ['standard-default', 'standard-lead', 'scoring-default', 'scoring-cross-balanced']) {
    let s = rule.create(preset(id));
    const { grid } = s;
    function score(state: Position, depth: number): number {
      const outcome = rule.outcome(state, grid);
      if (outcome?.kind === 'win') {
        return (outcome.winner === state.current ? 1 : -1) * (1_000_000 - rule.movesPlayed!(state, grid));
      }
      if (outcome) return 0;
      if (!depth) return evaluateLeaf(state);
      return Math.max(...rule.legal(state, grid).map(m => -score(rule.apply(state, grid, m), depth - 1)));
    }
    for (let n = 0; !rule.outcome(s, grid); n++) {
      const moves = rule.legal(s, grid);
      if (n % Math.ceil(s.cells.length / 8) === 1 || moves.length <= 2) {
        const best = score(s, maxDepth);
        const move = minimaxSearch(rule, s, s.current, { maxDepth, temperature: 0, timeLimitMs: 0 }, rng);
        expect(-score(rule.apply(s, grid, move), maxDepth - 1),
          `${id} 第 ${n + 1} 步`).toBe(best);
      }
      s = rule.apply(s, grid, moves[rng.int(moves.length)]!);
    }
  }
});
