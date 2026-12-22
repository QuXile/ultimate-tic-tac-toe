import { expect, it } from 'vitest';
import { standardRule, RULES } from '../rules';
import { checkSettings } from '../settings';
import { createArchive } from '../archive';
import { loadArchive, saveArchive } from '../storage/save';
import { customRouting, routingOf } from './routing';

it('任意格可指向同一个宫，落子后的可选宫与映射表一致', () => {
  for (const rule of RULES) {
    const settings = { ...rule.defaults(), firstCells: '*', cols: 4, rows: 3 };
    const grid = rule.grid(settings);
    const raw = customRouting(grid, [5, 5, 6, 6, 0, 3, 5, 1, 2, 8, 10, 4]);
    for (const routing of ['same', 'opposite', 'flipX', 'flipY', raw]) {
      const targets = routingOf(grid, routing);
      const s = rule.create({ ...settings, routing });
      for (const move of rule.legal(s, grid)) {
        const next = rule.legal(rule.apply(s, grid, move), grid);
        expect(new Set(next.map(m => m.board))).toEqual(new Set([targets[move.cell]]));
      }
    }
    for (const routing of [raw.replace('4x3', '3x4'), '4x3:1', raw + ',2', raw.replace(':6', ':13'), 'clockwise']) {
      expect(checkSettings(rule.settings(), { ...settings, routing }).ok).toBe(false);
    }
  }
});

it('粘贴的宫号从一开始，与逐格指定使用同一份映射', () => {
  const grid = standardRule.grid(standardRule.defaults());
  expect(customRouting(grid, '7 9 2，5,5 1、3\n2 1')).toBe(customRouting(grid, [6, 8, 1, 4, 4, 0, 2, 1, 0]));
  for (const s of ['1 2', '1 2 3 4 5 6 7 8 10', '0 1 2 3 4 5 6 7 8']) expect(() => customRouting(grid, s)).toThrow();
});

it('非对称映射不能把不同后续局面合并成同一个候选', () => {
  const rule = standardRule;
  const s = rule.create({ ...rule.defaults(), routing: '3x3:2,2,3,4,5,6,7,8,9' });
  const moves = rule.legal(s, s.grid);
  expect(rule.symmetryGroups!(s, s.grid, moves)).toHaveLength(moves.length);
});

it('自定义映射可无损读回', () => {
  for (const rule of RULES) {
    const settings = { ...rule.defaults(), routing: '3x3:3,2,2,4,5,6,1,1,1' };
    const archive = createArchive({
      settings, ruleId: rule.meta.id, ruleVersion: rule.meta.version,
      seats: [{ kind: 'human' }, { kind: 'human' }], maxMoves: 81,
    });
    expect(loadArchive(rule, saveArchive(archive)).config.settings).toEqual(settings);
  }
});
