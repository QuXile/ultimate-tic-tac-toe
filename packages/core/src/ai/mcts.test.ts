import { expect, it } from 'vitest';
import { encodeMove } from '../grid';
import { createRng } from '../rng';
import { RULES, scoringRule, standardRule } from '../rules';
import { mctsSearch, MCTS_TUNING_DEFAULTS } from './mcts';

const options = { ...MCTS_TUNING_DEFAULTS, iterations: 256 };

it('只有一次模拟时也不漏直接胜局，不把能避开的胜局送给对手', () => {
  for (const rule of RULES) {
    const settings = { ...rule.defaults(), cols: 2, rows: 2 };
    const grid = rule.grid(settings);
    const rng = createRng(1);
    const wins = (state: unknown, p: number) => {
      const result = rule.outcome(state, grid);
      return result?.kind === 'win' && result.winner === p;
    };
    for (let game = 0; game < 20; game++) {
      let state = rule.create(settings);
      while (!rule.outcome(state, grid)) {
        const player = rule.current(state);
        const moves = rule.legal(state, grid);
        const ranks = new Map(moves.map(move => {
          const child = rule.apply(state, grid, move);
          const loss = wins(child, 1 - player) || rule.legal(child, grid)
            .some(m => wins(rule.apply(child, grid, m), 1 - player));
          return [encodeMove(move), wins(child, player) ? 1 : loss ? -1 : 0];
        }));
        const { move } = mctsSearch(rule, state, { ...options, iterations: 1, rng });
        expect(ranks.get(encodeMove(move)), rule.meta.name).toBe(Math.max(...ranks.values()));
        state = rule.apply(state, grid, moves[rng.int(moves.length)]!);
      }
    }
  }
});

it('积分残局中能区分必胜与和棋，确认胜局后提前结束', () => {
  const rule = scoringRule;
  let state = rule.create({ ...rule.defaults(), cols: 2, rows: 2 });
  for (const at of [7, 15, 14, 9, 4, 3]) {
    const move = rule.legal(state, state.grid).find(m => m.board * 4 + m.cell === at)!;
    state = rule.apply(state, state.grid, move);
  }
  const result = mctsSearch(rule, state, { ...options, rng: createRng(74) });
  expect(result.proof).toEqual({ kind: 'win', winner: 0 });
  expect(encodeMove(result.move)).toBe('3-1');
  expect(result.iterations).toBeLessThan(options.iterations);
});

it('开局按对称轨道分配，实际落子与备注引用同一组访问数', () => {
  const state = standardRule.create(standardRule.defaults());
  const legal = standardRule.legal(state, state.grid);
  const groups = standardRule.symmetryGroups!(state, state.grid, legal);
  const iterations = 16_385;
  const result = mctsSearch(standardRule, state, { ...options, iterations, rng: createRng(9) });
  const group = groups.find(g => g.some(m => encodeMove(m) === encodeMove(result.move)))!;
  const visits = new Map(result.children.map(child => [encodeMove(child.move), child.visits]));
  expect(visits.size).toBe(groups.length);
  expect(visits.get(encodeMove(group[0]!))).toBe(result.selectedVisits);
  expect([...visits.values()].reduce((a, b) => a + b)).toBe(iterations);
});

it('次数、时间和节点上限都能交出合法落子', () => {
  const state = standardRule.create(standardRule.defaults());
  const legal = standardRule.legal(state, state.grid).map(encodeMove);
  let t = 0;
  for (const limits of [{ iterations: 0 }, { maxNodes: 3 }, { timeLimitMs: 1, now: () => t++ }]) {
    const result = mctsSearch(standardRule, state, { ...options, ...limits });
    expect(legal).toContain(encodeMove(result.move));
    expect(result.iterations).toBeLessThan(options.iterations);
  }
});
