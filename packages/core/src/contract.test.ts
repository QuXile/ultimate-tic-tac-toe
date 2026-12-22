import { expect, it } from 'vitest';
import { decodeMove, encodeMove, linesOf, markOf } from './grid';
import { createRng } from './rng';
import { RULES, standardRule, scoringRule, type StandardState, type ScoringState } from './rules';
import { mv } from './test/mv';

it('从开局到终局，规则落子、棋盘占领与画出的每一条得分线一致', () => {
  const rng = createRng(38);
  for (const rule of RULES) {
    for (const [cols, rows, k, lockWhen, lockRoute, crossLines] of [
      [2, 2, 2, 'line', 'end', true],
      [3, 3, 3, 'line', 'free', false],
      [3, 5, 3, 'anyStuck', 'free', false],
      [5, 3, 2, 'never', 'end', true],
      [5, 5, 4, 'bothStuck', 'free', true],
    ] as const) {
      const settings = { ...rule.defaults(), cols, rows, k, lockWhen, lockRoute, crossLines, routing: 'flipY' };
      const grid = rule.grid(settings);
      const n = grid.cells;
      let state = rule.create(settings) as StandardState | ScoringState;
      expect(state.grid).toMatchObject({ cols, rows, k });
      expect(() => rule.apply(state, grid, mv(n, 0))).toThrow();
      for (let step = 0; step <= n * n; step++) {
        const legal = rule.legal(state, grid);
        const over = rule.outcome(state, grid);
        expect(over === null).toBe(legal.length > 0);
        if (!legal.length) break;
        const move = legal[rng.int(legal.length)]!;
        const prev = state;
        state = rule.apply(state, grid, decodeMove(encodeMove(move))) as typeof state;
        const at = move.board * n + move.cell;
        expect(prev.cells[at]).toBe(0);
        expect(state.cells[at]).toBe(markOf(prev.current));
        if (state.nextBoard !== null) expect(state.nextBoard).toBe(prev.routes[move.cell]);
      }
      const result = rule.outcome(state, grid);
      expect(result).not.toBeNull();
      const view = rule.view(state, grid, []);
      if ('scores' in state) {
        const lines = view.flatLines ?? view.lines!;
        const scores = [0, 1].map(player => lines.filter(line => line.player === player).length);
        expect(state.scores).toEqual(scores);
        expect(rule.info!(state, grid, result)).toMatchObject({ values: scores });
      } else {
        for (const [b, owner] of state.owners.entries()) {
          if (owner === null) continue;
          expect(linesOf(grid).some(line => line.every(i => state.cells[b * n + i] === owner + 1))).toBe(true);
        }
        if (!state.target && result?.kind === 'win') {
          const owners = state.owners;
          expect(linesOf(grid).some(line => line.every(i => owners[i] === result.winner))).toBe(true);
        }
      }
    }
  }
});

it('赢下的宫按设置封锁，指向该宫时可自由选择或结束', () => {
  for (const lockRoute of ['free', 'end']) {
    const rule = standardRule;
    let s = rule.create({ ...rule.defaults(), cols: 2, rows: 2, lockRoute });
    for (const i of [0, 1, 4, 2]) s = rule.apply(s, s.grid, mv(i >> 2, i % 4));
    expect(s.owners[0]).toBe(1);
    expect(rule.legal(s, s.grid).every(move => move.board !== 0)).toBe(true);
    s = rule.apply(s, s.grid, mv(2, 0));
    expect(s.nextBoard).toBe(lockRoute === 'free' ? null : 0);
    expect(rule.outcome(s, s.grid)).toEqual(lockRoute === 'free' ? null : { kind: 'draw' });
  }
});

it('积分局同分按选择的条件判定，指定赢家时忽略步数', () => {
  const initial = scoringRule.create(scoringRule.defaults());
  expect(scoringRule.legal(initial, initial.grid)).toEqual([1, 3, 5, 7].map(i => mv(4, i)));
  const steps = [9, 7, 12, 1, 4, 3, 14, 11, 13, 5, 6, 10, 8, 0, 2];
  for (const [tieBreak, winner] of [['first', 0], ['second', 1], ['none', null], ['moves', 1]] as const) {
    let end = scoringRule.create({ ...scoringRule.defaults(), cols: 2, rows: 2, tieBreak });
    for (const i of steps) end = scoringRule.apply(end, end.grid, mv(i >> 2, i % 4));
    expect(end.scores).toEqual([5, 5]);
    expect(scoringRule.outcome(end, end.grid)).toEqual(winner === null ? { kind: 'draw' } : { kind: 'win', winner });
  }
});
