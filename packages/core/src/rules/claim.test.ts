import { expect, it } from 'vitest';
import { conquest } from '../test/game';
import { mv } from '../test/mv';
import { gameRule as rule } from './index';

function play(target: number, moves: number[], race = false) {
  let state = rule.create({ ...conquest, cols: 2, rows: 2, target: target || -1, ranking: race ? 'territory,earlier' : 'territory' });
  for (const index of moves) state = rule.apply(state, state.grid, mv(index >> 2, index % 4));
  return rule.outcome(state, state.grid);
}

it('抢宫按数量胜出，达到目标时立即结束，默认目标为过半', () => {
  const opening = [0, 1, 4, 2];
  expect(play(1, opening)).toEqual({ kind: 'win', winner: 1 });
  expect(play(0, opening)).toBeNull();
  const three = [4, 0, 1, 5, 6, 10, 9, 13, 11, 14, 2];
  expect(play(0, three.slice(0, -1))).toBeNull();
  expect(play(0, three)).toEqual({ kind: 'win', winner: 0 });
  expect(play(4, three)).toEqual({ kind: 'win', winner: 0 });
  const tied = [10, 8, 2, 11, 15, 12, 1, 6, 7, 14, 4];
  expect(play(0, tied)).toEqual({ kind: 'draw' });
  expect(play(0, tied, true)).toEqual({ kind: 'win', winner: 1 });
  expect(() => rule.create({ ...conquest, target: 10 })).toThrow(/获胜宫数/);
});
