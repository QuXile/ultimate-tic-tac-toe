import { expect, it } from 'vitest';
import { checkSettings, EVALUATIONS, withDefaults } from '@uttt/core';
import { appliedFields, currentDraft } from './form';

const profile = EVALUATIONS.fairness;
const fields = profile.fields.mcts;
const batch = 'fairnessPlayouts';
const original = withDefaults(profile.all, { [batch]: 7000 });

it('修改别组的误差目标保留采样草稿，替换本组预设或转为只读时丢弃草稿', () => {
  const draft = { base: withDefaults(fields, original), next: { [batch]: -1 } };
  const other = withDefaults(fields, { ...original, [profile.tolerance.key]: .02 });
  expect(currentDraft(draft, other, false)).toBe(draft);
  expect(currentDraft(draft, other, true)).toBeUndefined();
  expect(currentDraft(draft, { ...other, [batch]: 9000 }, false)).toBeUndefined();
});

it('从无效的快速模拟输入切到逐手对弈，保留原来的每批次数且不提交组外值', () => {
  const values = { ...original, [batch]: -1 };
  expect(checkSettings(profile.all, values).ok).toBe(false);
  const duel = checkSettings(profile.all, { ...values, [profile.method]: 'duel' });
  expect(duel.ok).toBe(true);
  expect(appliedFields(fields, original, duel.values)).toEqual({
    ...withDefaults(fields, original), [profile.method]: 'duel',
  });
});
