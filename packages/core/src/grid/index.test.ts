import { expect, it } from 'vitest';
import { asBoardId, asCellId, countOwnedThrough, decodeMove, flatCellIndexes, flatIndex, resolveGrid } from '.';
import { createRng } from '../rng';

it('跨宫坐标可往返，增量得分与四个方向逐格计数一致', () => {
  const rng = createRng(539);
  for (const [cols, rows, k] of [[2, 2, 2], [3, 5, 3], [4, 3, 2], [5, 5, 4]] as const) {
    const g = resolveGrid({ cols, rows, k });
    const indexes = flatCellIndexes(g);
    const cells = Array.from({ length: g.boards * g.cells }, () => rng.int(3));
    const width = cols * cols;
    const height = rows * rows;
    for (let i = 0; i < cells.length; i++) {
      const b = asBoardId(Math.floor(i / g.cells));
      const c = asCellId(i % g.cells);
      const at = flatIndex(g, b, c);
      expect(indexes[at]).toBe(i);
      if (!cells[i]) continue;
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
      expect(countOwnedThrough(cells, g, b, c, cells[i] === 1 ? 0 : 1, true)).toBe(count);
    }
  }
});

it('损坏的走法和盘面尺寸不能被静默改写', () => {
  for (const key of ['0-', '0- ', '1--1', '01-1', '1.0-2', '2e1-1']) expect(() => decodeMove(key), key).toThrow();
  for (const config of [{ rows: 0 }, { rows: 6 }, { cols: 6 }, { k: 1 }, { k: 4 }]) {
    expect(() => resolveGrid({ cols: 3, rows: 3, k: 0, ...config })).toThrow();
  }
});
