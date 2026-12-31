import { expect, it } from 'vitest';
import { gameRule, presetSettings, scoring } from '@uttt/core';
import { comparisonChoices, editRules, winChoices } from './edit';

it('不判归属时清除相应的禁落和计分，保留其余比较与可撤回的原稿', () => {
  const before = { ...presetSettings('territory-sprint'), banX: 'owned', banO: 'ownLine', ranking: 'score,territory,local,fewer' };
  const { next } = editRules(before, { ownership: 'none' });
  expect(gameRule.create(next)).toMatchObject({
    ban: ['never', 'ownLine'], goals: { goalScore: 12, boardWeight: 0, ranking: ['score', 'fewer'] },
  });
  expect(before).toMatchObject({ banX: 'owned', boardWeight: 3, ranking: 'score,territory,local,fewer' });
});

it('改为全盘连宫即胜时，移除终局时必然相同的全盘连宫条数，保留其余比较和统计', () => {
  const before = { ...gameRule.defaults(), winMacro: false, macroWeight: 2, ranking: 'macro,territory,fewer' };
  const { next, adjusted } = editRules(before, { winMacro: true });
  expect(next).toMatchObject({ ranking: 'territory,fewer', macroWeight: 2 });
  expect(adjusted).toHaveLength(1);
});

it('撤掉最后一项计分时原稿仍可恢复，草稿可改为按线数决胜', () => {
  const before = { ...gameRule.defaults(), winMacro: false, localWeight: 1, goalScore: 10, ranking: 'score' };
  const edit = editRules(before, { localWeight: 0 });
  const score = scoring(edit.next);
  expect(edit.next).toMatchObject({ goalScore: 0, ranking: '' });
  expect(() => gameRule.create(edit.next)).toThrow(/即时获胜/);
  expect(winChoices(edit.next, score).map(([key]) => key)).toContain('goalLocal');
  expect(comparisonChoices(edit.next, [], score)).toContain('local');
  const repair = editRules(edit.next, { ranking: 'local' });
  expect(gameRule.create(repair.next).goals.ranking).toEqual(['local']);
  expect(gameRule.create(edit.before).goals).toMatchObject({ localWeight: 1, goalScore: 10, ranking: ['score'] });
});
