import { expect, it } from 'vitest';
import { resolveGrid } from '../grid';
import { gameRule as rule } from '../rules';
import { scoring } from '../test/game';
import type { Mark } from '../types';
import { mv } from '../test/mv';
import { OPENING_PATTERNS, customOpening, openingMasks, parseOpening } from './opening';

const square = (n: number) => resolveGrid({ cols: n, rows: n, k: 0 });
const grid = square(3);

it('首步只开放宫格交叉位置，落下同一子后局面与不限首步完全相同', () => {
  const free = rule.create(rule.defaults());
  const regions: Record<string, number[]> = {
    '*': [0, 1, 2, 3, 4, 5, 6, 7, 8], center: [4], corner: [0, 2, 6, 8], side: [1, 3, 5, 7], edge: [0, 1, 2, 3, 5, 6, 7, 8],
  };
  for (const { value: firstBoards } of OPENING_PATTERNS) for (const { value: firstCells } of OPENING_PATTERNS) {
    const s = rule.create({ ...rule.defaults(), firstBoards, firstCells });
    const expected = regions[firstBoards]!.flatMap(b => regions[firstCells]!.map(c => mv(b, c)));
    expect(rule.legal(s, s.grid)).toEqual(expected);
    expect(rule.apply(s, s.grid, expected[0]!)).toEqual(rule.apply(free, free.grid, expected[0]!));
  }
});

it('图形起点按宫保存，矩形换向、空选、越界都不能开局', () => {
  const rectangle = resolveGrid({ cols: 3, rows: 5, k: 0 });
  const vertical = openingMasks(rectangle, { firstBoards: 'corner', firstCells: 'center' });
  const raw = customOpening(rectangle, vertical);
  expect(parseOpening(raw, rectangle).moves).toEqual([0, 2, 12, 14].map(b => mv(b, 7)));
  expect(parseOpening(raw, resolveGrid({ cols: 5, rows: 3, k: 0 })).error).toBeTruthy();
  expect(parseOpening({ firstCells: 'center' }, square(4)).moves).toHaveLength(64);
  expect(parseOpening({}, grid)).toEqual({ moves: null, error: null });
  for (const masks of [[], new Array(9).fill(0), new Array(9).fill(512), new Array(9).fill(-1)]) {
    expect(parseOpening(customOpening(grid, masks), grid).error).toBeTruthy();
  }
});

it('落子限制区分宫内已有连线、一方无新线、双方无新线和满宫', () => {
  for (const [pattern, expected] of [
    ['x........', [null, null, null, null]],
    ['xxx......', ['both', null, null, null]],
    ['xxooo..o.', [null, 'both', null, null]],
    ['xoxxoooxx', ['full', 'full', 'full', 'full']],
  ] as const) {
    const actual = (['line', 'anyStuck', 'bothStuck', 'never'] as const).map(ban => {
      const state = rule.create({ ...rule.defaults(), banX: ban, banO: ban });
      const cells = state.cells.slice();
      for (let i = 1; i < pattern.length; i++) cells[i] = '.xo'.indexOf(pattern[i]!) as Mark;
      const next = rule.apply({ ...state, cells }, grid, mv(0, 0));
      return rule.view(next, grid, []).boardBan[0];
    });
    expect(actual).toEqual(expected);
  }
});

it('切换尺寸、非法尝试和分支回看都不能改写上一局面', () => {
  const a = rule.create(rule.defaults());
  const root = rule.apply(a, grid, mv(0, 1));
  const left = rule.apply(root, grid, mv(1, 2));
  const other = rule.create({ ...scoring, cols: 4, rows: 3, firstBoards: '*', firstCells: '*' });
  rule.apply(other, other.grid, mv(4, 3));
  expect(() => rule.apply(root, grid, mv(0, 3))).toThrow();
  const right = rule.apply(root, grid, mv(1, 3));
  expect(right.cells[11]).toBe(0);
  expect(right.nextBoard).toBe(3);
  expect(rule.apply(root, grid, mv(1, 2))).toEqual(left);
});
