import { expect, it } from 'vitest';
import { decodeMove, encodeMove, linesOf, markOf } from './grid';
import { createRng } from './rng';
import { gameRule as rule } from './rules';
import { conquest, scoring } from './test/game';
import { mv } from './test/mv';

it('从开局到终局，规则落子、棋盘占领与画出的每一条得分线一致', () => {
  const rng = createRng(38);
  for (const base of [rule.defaults(), conquest, scoring]) {
    for (const [cols, rows, k, ban, unavailable, crossLines] of [
      [2, 2, 2, 'line', 'end', true],
      [3, 3, 3, 'line', 'free', false],
      [3, 5, 3, 'anyStuck', 'free', false],
      [5, 3, 2, 'never', 'end', true],
      [5, 5, 4, 'bothStuck', 'free', true],
    ] as const) {
      const settings = { ...base, cols, rows, k, banX: ban, banO: ban, unavailable, crossWeight: +(base === scoring && crossLines), routing: 'flipY' };
      const grid = rule.grid(settings);
      const n = grid.cells;
      let state = rule.create(settings);
      expect(state.grid).toMatchObject({ cols, rows, k });
      expect(() => rule.apply(state, grid, mv(n, 0))).toThrow();
      for (let step = 0; step <= n * n; step++) {
        const legal = rule.legal(state, grid);
        const over = rule.outcome(state, grid);
        expect(over === null).toBe(legal.length > 0);
        if (!legal.length) break;
        const move = legal[rng.int(legal.length)]!;
        const prev = state;
        state = rule.apply(state, grid, decodeMove(encodeMove(move)));
        const at = move.board * n + move.cell;
        expect(prev.cells[at]).toBe(0);
        expect(state.cells[at]).toBe(markOf(prev.current));
        if (state.nextBoard !== null) expect(state.nextBoard).toBe(prev.routes[move.cell]);
      }
      const result = rule.outcome(state, grid);
      expect(result).not.toBeNull();
      const view = rule.view(state, grid, []);
      if (base === scoring) {
        const lines = [...view.flatLines!, ...view.lines!];
        const scores = [0, 1].map(player => lines.filter(line => line.player === player).length);
        expect(state.scores).toEqual(scores);
        expect(rule.info!(state, grid, result)).toMatchObject({ values: scores });
      } else {
        for (const [b, owner] of state.owners.entries()) {
          if (owner === null) continue;
          expect(linesOf(grid).some(line => line.every(i => state.cells[b * n + i] === owner + 1))).toBe(true);
        }
        if (!state.goals.target && result?.kind === 'win') {
          const owners = state.owners;
          expect(linesOf(grid).some(line => line.every(i => owners[i] === result.winner))).toBe(true);
        }
      }
    }
  }
});

it('指向双方都不能落子的宫时可自由选择或结束', () => {
  for (const unavailable of ['free', 'end']) {
      let s = rule.create({ ...rule.defaults(), cols: 2, rows: 2, unavailable });
    for (const i of [0, 1, 4, 2]) s = rule.apply(s, s.grid, mv(i >> 2, i % 4));
    expect(s.owners[0]).toBe(1);
    expect(rule.legal(s, s.grid).every(move => move.board !== 0)).toBe(true);
    s = rule.apply(s, s.grid, mv(2, 0));
    expect(s.nextBoard).toBe(unavailable === 'free' ? null : 0);
    expect(rule.outcome(s, s.grid)).toEqual(unavailable === 'free' ? null : { kind: 'draw' });
  }
});

it('积分局同分按选择的条件判定，指定赢家时忽略步数', () => {
  const initial = rule.create(scoring);
  expect(rule.legal(initial, initial.grid)).toEqual([1, 3, 5, 7].map(i => mv(4, i)));
  const steps = [9, 7, 12, 1, 4, 3, 14, 11, 13, 5, 6, 10, 8, 0, 2];
  for (const [tieBreak, winner] of [['first', 0], ['second', 1], ['draw', null], ['moves', 1]] as const) {
    let end = rule.create({ ...scoring, cols: 2, rows: 2,
      ranking: tieBreak === 'moves' ? 'score,fewer' : 'score', fallback: tieBreak === 'moves' ? 'draw' : tieBreak });
    for (const i of steps) end = rule.apply(end, end.grid, mv(i >> 2, i % 4));
    expect(end.scores).toEqual([5, 5]);
    expect(rule.outcome(end, end.grid)).toEqual(winner === null ? { kind: 'draw' } : { kind: 'win', winner });
  }
});

function contest(settings: Record<string, string>, tail: string) {
  let state = rule.create({ ...rule.defaults(), ownership: 'last', banX: 'owned', banO: 'owned', ...settings });
  let board = 2;
  for (const code of '143463253573' + tail) {
    const cell = Number(code) - 1;
    state = rule.apply(state, state.grid, mv(board, cell));
    board = cell;
  }
  return state;
}

it('转移归属后对调禁落方，取消归属后双方都可重入', () => {
  const first = contest({}, '3');
  expect(rule.view(first, first.grid, []).boardBan[2]).toBe(0);
  expect(first.nextBoard).toBe(2);
  for (const [ownership, owner] of [['first', 0], ['last', 1], ['lead', null], ['cancel', null]] as const) {
    const s = contest({ ownership }, '36');
    expect(s.owners[2]).toBe(owner);
    expect(rule.view(s, s.grid, []).boardBan[2]).toBe(owner);
    const next = contest({ ownership }, '3693');
    expect(next.nextBoard).toBe(owner === 0 ? null : 2);
    expect(rule.legal(next, next.grid).some(m => m.board === 2)).toBe(owner !== 0);
  }
});

it('单方禁落同样适用于自由选宫，结算保留目标宫', () => {
  const config = { banX: 'never', banO: 'otherLine' };
  const free = contest(config, '3');
  expect(free.nextBoard).toBeNull();
  expect(rule.view(free, free.grid, []).boardBan[2]).toBe(1);
  expect(rule.legal(free, free.grid).some(m => m.board === 2)).toBe(false);
  expect(() => rule.apply(free, free.grid, mv(2, 5))).toThrow();
  const end = contest({ ...config, unavailable: 'end' }, '3');
  expect(end.nextBoard).toBe(2);
  expect(rule.outcome(end, end.grid)).toEqual({ kind: 'draw' });
  expect(rule.view(end, end.grid, []).endReason).toContain('第 3 宫');
});

it('跨宫计分不参与禁落判定', () => {
  let s = rule.create({ ...scoring, firstBoards: '*', firstCells: '*', crossWeight: 1, banX: 'line', banO: 'line' });
  for (const move of [mv(0, 2), mv(2, 1), mv(1, 0), mv(0, 1), mv(1, 1)]) s = rule.apply(s, s.grid, move);
  expect(s.scores).toEqual([1, 0]);
  expect(rule.view(s, s.grid, []).boardBan.every(value => value === null)).toBe(true);
});

it('盘面和指引相同，连线顺序不同，归属必须独立保留', () => {
  const a = contest({ banX: 'never', banO: 'never' }, '36937839');
  const b = contest({ banX: 'never', banO: 'never' }, '78369339');
  expect(a.cells).toEqual(b.cells);
  expect([a.current, a.nextBoard]).toEqual([b.current, b.nextBoard]);
  expect([a.owners[2], b.owners[2]]).toEqual([1, 0]);
});
