import { expect, it } from 'vitest';
import { gameRule, presetSettings } from '@uttt/core';
import { editRules } from './edit';

it('不判归属时清除相应的禁落和计分，保留其余比较与可撤回的原稿', () => {
  const before = { ...presetSettings('territory-sprint'), banX: 'owned', banO: 'ownLine', ranking: 'score,territory,local,fewer' };
  const { next } = editRules(before, { ownership: 'none' });
  expect(gameRule.create(next)).toMatchObject({
    ban: ['never', 'ownLine'], goals: { goalScore: 12, boardWeight: 0, ranking: ['score', 'fewer'] },
  });
  expect(before).toMatchObject({ banX: 'owned', boardWeight: 3, ranking: 'score,territory,local,fewer' });
});

it('改为大盘连线即胜时，移除终局时必然相同的大盘线数，保留其余比较和统计', () => {
  const before = { ...gameRule.defaults(), winMacro: false, macroWeight: 2, ranking: 'macro,territory,fewer' };
  const { next, adjusted } = editRules(before, { winMacro: true });
  expect(next).toMatchObject({ ranking: 'territory,fewer', macroWeight: 2 });
  expect(adjusted).toHaveLength(1);
});
