import { expect, it } from 'vitest';
import { evaluateLeaf } from '../wasm';
import { createRng } from '../../rng';
import { specializedStrategy, searchProfile } from '../strategy';
import type { Settings } from '../../types';
import type { Position } from '../../engine';
import { gameRule as rule } from '../../rules';
import { conquest, scoring, preset } from '../../test/game';
import { minimaxSearch } from './search';

function checkSearch(base: Settings) {
  const rng = createRng(90123);
  const variants = ([
    [2, 2, 2, 'line', 'free', false], [3, 3, 3, 'never', 'end', true],
    [3, 3, 3, 'line', 'free', false], [4, 3, 2, 'anyStuck', 'free', true],
    [2, 2, 2, 'ownStuck', 'end', false, 'last', 'never'],
    [3, 3, 2, 'ownLine', 'free', false, 'lead', 'otherLine'],
    [3, 3, 3, 'bothLines', 'free', true, 'cancel', 'line'],
    [2, 3, 2, 'never', 'free', false, 'last'],
    [3, 4, 3, 'bothStuck', 'end', true], [5, 5, 4, 'line', 'free', false],
  ] as const).map(([cols, rows, k, banX, unavailable, crossLines, ownership = 'first', banO = banX]) => {
    const routing = cols === 3 && rows === 3 ? '3x3:9,2,2,7,3,8,8,6,2' : 'flipY';
    return { ...base, cols, rows, k, banX, banO, unavailable, routing,
      ...base === scoring ? { crossWeight: +crossLines } :
        { ownership, ...cols === 3 && ownership === 'first' ? { ranking: 'territory,earlier' } : {} } };
  });
  const contest = base === scoring ? [preset('scoring-exclusive')] : [
    ...base === conquest ? [preset('conquest-first')] : [],
    { ...base, ownership: 'last', banX: 'owned', banO: 'owned' },
    { ...base, ownership: 'lead', banX: 'rivalOwned', banO: 'never' },
  ];
  for (const settings of [...variants, ...contest, base]) {
    let s = rule.create(settings);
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
    const maxDepth = grid.cells <= 9 ? 3 : 2;
    for (let n = 0; !rule.outcome(s, grid); n++) {
      const moves = rule.legal(s, grid);
      if (n % Math.ceil(s.cells.length / 8) === 1 || moves.length <= 2) {
        const best = score(s, maxDepth);
        const move = minimaxSearch(rule, s, s.current, { maxDepth, strategy: specializedStrategy(searchProfile(s), 'minimax')!.id, temperature: 0, timeLimitMs: 0 }, rng);
        expect(-score(rule.apply(s, grid, move), maxDepth - 1),
          `${rule.meta.name} ${grid.cols}×${grid.rows} 第 ${n + 1} 步`).toBe(best);
      }
      s = rule.apply(s, grid, moves[rng.int(moves.length)]!);
    }
  }
}

it('剪枝和增量评估选出的着法与不剪枝的逐局面穷举同分', () => {
  for (const base of [rule.defaults(), conquest, scoring, preset('line-points')]) checkSearch(base);
});
