import { expect, it } from 'vitest';
import { resolveGrid } from '@uttt/core';
import { heatSquares, paintStroke, selectionPaths } from './heatGrid';

it('快速拖过多宫按第一格增删，折返不反选，原选区保持不变', () => {
  const grid = resolveGrid({ cols: 3, rows: 3, k: 0 });
  const squares = heatSquares(grid);
  const before = [0, 16, 0, 0, 1, 0, 0, 0, 0];
  const across = paintStroke(grid, squares, before, 3, 23, true, false);
  expect(across).toEqual([56, 56, 56, 0, 1, 0, 0, 0, 0]);
  expect(paintStroke(grid, squares, across, 23, 3, true, false)).toEqual(across);
  expect(paintStroke(grid, squares, across, 23, 3, false, false)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  expect(before[1]).toBe(16);
});

it('矩形图按实际行列对称编辑，不引入九十度旋转', () => {
  const grid = resolveGrid({ cols: 4, rows: 3, k: 0 });
  const squares = heatSquares(grid);
  expect(paintStroke(grid, squares, Array(12).fill(0), 0, 0, true, true))
    .toEqual([1, 0, 0, 8, 0, 0, 0, 0, 256, 0, 0, 2048]);
});

it('625 格对角拖动不波及仅在交点接触的格子', () => {
  const grid = resolveGrid({ cols: 5, rows: 5, k: 0 });
  const masks = paintStroke(grid, heatSquares(grid), Array(25).fill(0), 0, 624, true, false);
  expect(masks).toEqual(Array.from({ length: 25 }, (_, i) => i % 6 === 0 ? 0x1041041 : 0));
});

it('可选格只描外轮廓，跨宫合并，孔洞不漏边', () => {
  const grid = resolveGrid({ cols: 2, rows: 3, k: 0 });
  const squares = heatSquares(grid);
  const empty = Array(grid.boards).fill(0);
  expect(selectionPaths(squares, empty).edge).toBe('');
  const strip = paintStroke(grid, squares, empty, 0, 7, true, false);
  expect(selectionPaths(squares, strip).edge).toBe('M0.1 0.1H3.9M0.1 0.9H3.9M0.1 0.1V0.9M3.9 0.1V0.9');
  const full = Array(grid.boards).fill(63);
  const outline = selectionPaths(squares, full).edge;
  expect(outline.split('M')).toHaveLength(5);
  const hole = selectionPaths(squares, paintStroke(grid, squares, full, 3, 3, false, false));
  expect(hole.inner).toContain('M0.83 0.83H2.17');
  expect(hole.edge.split('M')).toHaveLength(9);
  expect(hole.edge).toContain('M0.9 0.9H2.1');
  expect(hole.edge).toContain('M2.1 0.9V2.1');
});
