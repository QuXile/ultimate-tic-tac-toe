import { expect, it } from 'vitest';
import { asBoardId, resolveGrid } from '../grid';
import { mv } from '../test/mv';
import { lockOf } from './locking';
import { customOpening, openingMasks, parseOpening } from './opening';

const square = (n: number) => resolveGrid({ cols: n, rows: n, k: 0 });
const grid = square(3);

it('图形起点按宫保存，矩形换向、空选、越界都不能开局', () => {
  const rectangle = resolveGrid({ cols: 3, rows: 5, k: 0 });
  const vertical = openingMasks(rectangle, 'corner-centers');
  const raw = customOpening(rectangle, vertical);
  expect(parseOpening(raw, rectangle).moves).toEqual([0, 2, 12, 14].map(b => mv(b, 7)));
  expect(parseOpening(raw, resolveGrid({ cols: 5, rows: 3, k: 0 })).error).toBeTruthy();
  expect(parseOpening('centers', square(4)).moves).toHaveLength(64);
  expect(parseOpening('*', grid)).toEqual({ moves: null, error: null });
  for (const masks of [[], new Array(9).fill(0), new Array(9).fill(512), new Array(9).fill(-1)]) {
    expect(parseOpening(customOpening(grid, masks), grid).error).toBeTruthy();
  }
});

it('宫内封锁区分已有连线、一方无新线和双方无新线', () => {
  for (const [pattern, expected] of [
    ['.........', [false, false, false]],
    ['xxx......', [true, false, false]],
    ['xxooo..o.', [false, true, false]],
    ['xoxxoooxx', [false, true, true]],
  ] as const) {
    const cells = [...pattern].map(c => '.xo'.indexOf(c));
    const actual = (['line', 'anyStuck', 'bothStuck', 'never'] as const).map(mode => lockOf(cells, grid, asBoardId(0), mode));
    expect(actual).toEqual([...expected, false]);
  }
});
