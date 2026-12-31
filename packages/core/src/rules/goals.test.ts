import { expect, it } from 'vitest';
import { mv } from '../test/mv';
import type { Settings } from '../types';
import { scoring } from '../mechanics/goals';
import { gameRule as rule, metricCounts } from './index';

function play(settings: Settings, moves: number[]) {
  let s = rule.create({
    cols: 2, rows: 2, routing: '2x2:1,1,1,1', banX: 'never', banO: 'never',
    ownership: 'last', winMacro: false, ranking: 'score', localWeight: 1, ...settings,
  });
  const n = s.grid.cells;
  for (const m of moves) s = rule.apply(s, s.grid, mv(Math.floor(m / n), m % n));
  return s;
}

it('易主时转移归属分，已成的宫内线仍各自计分', () => {
  const s = play({ boardWeight: 3 }, [0, 1, 2, 3]);
  expect(s.owners[0]).toBe(1);
  expect(s.local).toEqual([1, 1]);
  expect(s.scores).toEqual([1, 4]);
});

it('全盘连宫和宫内连线可使用不同长度，达标的最后一手优先于手数上限和用子更少', () => {
  const s = play({
    cols: 3, rows: 3, routing: '3x3:1,1,1,1,1,1,1,1,1', banX: 'line', banO: 'line',
    winMacro: true, macroK: 2, localWeight: 2, macroWeight: 5, limit: 11, ranking: 'fewer',
  }, [0, 3, 1, 4, 2, 12, 9, 13, 10, 16, 11]);
  expect(s).toMatchObject({ end: 'victory', decision: 'macro', scores: [9, 0], settled: { winner: 0 } });
  const { parts } = scoring(s.goals);
  expect(parts.reduce((sum, p) => sum + metricCounts(s, p.metric)[0] * s.goals[p.key], 0)).toBe(s.scores[0]);
  expect(rule.legal(s, s.grid)).toEqual([]);
});

it('不同长度的宫间线只算跨界部分，交换终局顺序会交换赢家', () => {
  const moves = [0, 2, 1, 3, 4];
  const settings = { limit: 5, crossK: 3, crossWeight: 2 };
  const s = play({ ...settings, ranking: 'local,score,territory' }, moves);
  expect(s).toMatchObject({ end: 'limit', local: [1, 1], spanning: [1, 0], scores: [3, 1],
    decision: 'score', settled: { winner: 0 } });
  expect(play({ ...settings, ranking: 'local,territory,score' }, moves)).toMatchObject({
    decision: 'territory', settled: { winner: 1 },
  });
  expect(play({ ...settings, goalCross: 1, ranking: 'fewer' }, moves)).toMatchObject({
    end: 'victory', decision: 'cross', settled: { winner: 0 },
  });
});

it('拒绝相互矛盾的胜负条件', () => {
  expect(() => rule.create({ crossK: 1 })).toThrow(/宫间连子/);
  expect(() => rule.create({ ownership: 'none' })).toThrow(/归属/);
  expect(() => rule.create({ ranking: 'score' })).toThrow(/分值/);
  expect(() => rule.create({ winMacro: false })).toThrow(/至少/);
  expect(() => rule.create({ ownership: 'last', ranking: 'territory,earlier' })).toThrow(/首次归属/);
  expect(() => rule.create({ ranking: 'territory,local,earlier' })).toThrow(/紧跟/);
});
