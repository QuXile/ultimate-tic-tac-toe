import { expect, it } from 'vitest';
import { encodeMove } from '../grid';
import { RULES } from './index';

it('前三手合并对称走法时不丢失也不重复合法落点', () => {
  for (const rule of RULES) {
    for (const [cols, rows, firstCells] of [[3, 3, '*'], [3, 3, '3x3:0,0,0,0,33,0,0,0,0'], [3, 5, 'edge'], [5, 5, '*']] as const) {
      const settings = { ...rule.defaults(), cols, rows, firstCells };
      const grid = rule.grid(settings);
      let state = rule.create(settings);
      for (let ply = 0; ply < 3; ply++) {
        const legal = rule.legal(state, grid);
        const groups = rule.symmetryGroups!(state, grid, legal);
        expect(rule.movesPlayed!(state, grid)).toBe(ply);
        expect(groups.flat().map(encodeMove).sort()).toEqual(legal.map(encodeMove).sort());
        if (!ply && firstCells === '*') expect(groups.length).toBeLessThan(legal.length);
        state = rule.apply(state, grid, legal[0]!);
      }
    }
  }
});
