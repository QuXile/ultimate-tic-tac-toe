import { expect, it } from 'vitest';
import { asBoardId, asCellId, decodeMove, flatIndex, resolveGrid } from '.';
import { gameRule as rule } from '../rules';
import { scoring } from '../test/game';
import { createRng } from '../rng';

it('跨宫坐标可往返，增量得分与四个方向逐格计数一致', () => {
  const rng = createRng(539);
  for (const [cols, rows, k] of [[2, 2, 2], [3, 5, 3], [4, 3, 2], [5, 5, 4]] as const) {
    const g = resolveGrid({ cols, rows, k });
    const indexes = new Int32Array(g.cells ** 2);
    for (let b = 0; b < g.cells; ++b) for (let c = 0; c < g.cells; ++c)
      indexes[flatIndex(g, asBoardId(b), asCellId(c))] = b * g.cells + c;
    const state = rule.create({ ...scoring, cols, rows, k, firstBoards: '*', firstCells: '*', crossWeight: 1 });
    const cells = state.cells.slice();
    for (let i = 0; i < cells.length; ++i) cells[i] = rng.int(3) as 0 | 1 | 2;
    const width = cols * cols;
    const height = rows * rows;
    for (let i = 0; i < cells.length; i++) {
      const b = asBoardId(Math.floor(i / g.cells));
      const c = asCellId(i % g.cells);
      const at = flatIndex(g, b, c);
      expect(indexes[at]).toBe(i);
      if (cells[i] !== 1) continue;
      let count = 0;
      for (const [dx, dy] of [[1, 0], [1, 1], [1, -1], [0, 1]] as const) {
        for (let start = 1 - k; start <= 0; start++) {
          let matches = 0;
          for (let d = start; d < start + k; d++) {
            const x = at % width + d * dx;
            const y = Math.floor(at / width) + d * dy;
            if (x >= 0 && x < width && y >= 0 && y < height && cells[indexes[y * width + x]!] === cells[i]) matches++;
          }
          if (matches === k) count++;
        }
      }
      cells[i] = 0;
      expect(rule.apply({ ...state, cells }, g, { board: b, cell: c }).scores[0]).toBe(count);
      cells[i] = 1;
    }
  }
});

it('损坏的走法和盘面尺寸不能被静默改写', () => {
  for (const key of ['0-', '0- ', '1--1', '01-1', '1.0-2', '2e1-1']) expect(() => decodeMove(key), key).toThrow();
  for (const config of [{ rows: 0 }, { rows: 6 }, { cols: 6 }, { k: 1 }, { k: 4 }]) {
    expect(() => resolveGrid({ cols: 3, rows: 3, k: 0, ...config })).toThrow();
  }
});
