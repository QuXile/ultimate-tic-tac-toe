import { expect, it } from 'vitest';
import { TranspositionTable } from './tt';
import { linesOf } from '../../grid';
import { createRng } from '../../rng';
import type { Rule } from '../../rule';
import { conquestRule, scoringRule, standardRule, type ScoringState, type StandardState } from '../../rules';
import type { Move, Player, Rng } from '../../types';
import { evaluate } from './eval';
import { minimaxSearch } from './search';
import type { MinimaxConfig } from './settings';
import { standardEvaluate } from './standard-eval';
import { standardSearch } from './standard-search';

function fullScore(s: StandardState | ScoringState) {
  const { grid, current } = s;
  if ('scores' in s) return evaluate(s, current);
  let score = standardEvaluate(s, grid, current);
  for (let b = 0; b < grid.boards; b++) {
    if (s.owners[b] !== null) continue;
    for (const line of linesOf(grid)) {
      const marks = line.map(c => s.cells[b * grid.cells + c]).filter(Boolean);
      if (marks.length && marks.every(m => m === marks[0])) {
        score += (marks.length === grid.k - 1 ? 9 : 2) * (marks[0] === current + 1 ? 1 : -1);
      }
    }
  }
  return score;
}

function checkSearch<S extends StandardState | ScoringState>(
  rule: Rule<S>,
  search: (rule: Rule<S>, s: S, p: Player, config: MinimaxConfig, rng: Rng) => Move,
) {
  const rng = createRng(90123);
  for (const [cols, rows, k, lockWhen, lockRoute, crossLines] of [
    [2, 2, 2, 'line', 'free', false], [3, 3, 3, 'never', 'end', true],
    [3, 3, 3, 'line', 'free', false], [4, 3, 2, 'anyStuck', 'free', true],
    [3, 4, 3, 'bothStuck', 'end', true], [5, 5, 4, 'line', 'free', false],
  ] as const) {
    const routing = cols === 3 && rows === 3 ? '3x3:9,2,2,7,3,8,8,6,2' : 'flipY';
    let s = rule.create({ ...rule.defaults(), cols, rows, k, lockWhen, lockRoute, crossLines, routing, race: cols === 3 });
    const { grid } = s;
    function score(state: S, depth: number): number {
      const outcome = rule.outcome(state, grid);
      if (outcome?.kind === 'win') {
        return (outcome.winner === state.current ? 1 : -1) * (1_000_000 - rule.movesPlayed!(state, grid));
      }
      if (outcome) return 0;
      if (!depth) return fullScore(state);
      return Math.max(...rule.legal(state, grid).map(m => -score(rule.apply(state, grid, m), depth - 1)));
    }
    const maxDepth = grid.cells <= 9 ? 3 : 2;
    for (let n = 0; !rule.outcome(s, grid); n++) {
      const moves = rule.legal(s, grid);
      if (n % Math.ceil(s.cells.length / 8) === 1 || moves.length <= 2) {
        const best = score(s, maxDepth);
        const move = search(rule, s, s.current, { maxDepth, temperature: 0, timeLimitMs: 0 }, rng);
        expect(-score(rule.apply(s, grid, move), maxDepth - 1) === best,
          `${rule.meta.name} ${cols}×${rows} 第 ${n + 1} 步`).toBe(true);
      }
      s = rule.apply(s, grid, moves[rng.int(moves.length)]!);
    }
  }
}

it('剪枝和增量评估选出的着法与不剪枝的逐局面穷举同分', () => {
  checkSearch(standardRule, standardSearch);
  checkSearch(conquestRule, standardSearch);
  checkSearch(scoringRule, minimaxSearch);
});

it('跨手复用搜索结果时，改变连子长度或计分方式不会串用别局分数', () => {
  const config = { maxDepth: 4, temperature: 0, timeLimitMs: 0 };
  const shared = { ...config, tt: new TranspositionTable(config.maxDepth) };
  const rng = createRng(73);
  for (const k of [3, 2]) for (const crossLines of [false, true]) {
    const rule = scoringRule;
    let s = rule.create({ ...rule.defaults(), firstCells: '*', lockRoute: 'free', k, crossLines });
    for (const at of [0, 4, 1, 3, 0, 1, 5, 0]) {
      const legal = rule.legal(s, s.grid);
      const pick = (options: MinimaxConfig) => minimaxSearch(rule, s, s.current, options, rng);
      function score(state: ScoringState, depth: number): number {
        if (!depth) return fullScore(state);
        return Math.max(...rule.legal(state, s.grid).map(m => -score(rule.apply(state, s.grid, m), depth - 1)));
      }
      const result = (options: MinimaxConfig) => score(rule.apply(s, s.grid, pick(options)), config.maxDepth - 1);
      expect(result(shared), `k=${k}, crossLines=${crossLines}, at=${at}`).toEqual(result(config));
      s = rule.apply(s, s.grid, legal[at]!);
    }
  }
});
