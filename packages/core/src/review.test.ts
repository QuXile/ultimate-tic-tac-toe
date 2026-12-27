import { expect, it } from 'vitest';
import { moveOf } from './engine';
import { presetSettings } from './presets';
import { gameRule } from './rules';
import { reviewPosition } from './review';

function replay(moves: number[], preset = 'standard-default') {
  const root = gameRule.create(presetSettings(preset));
  return moves.reduce((s, id) => gameRule.apply(s, s.grid, moveOf(id, 9)), root);
}

it('短杀不能证明唯一胜着，同一局面允许更慢的赢法', () => {
  const s = replay([40,42,60,56,26,80,74,21,30,28,9,0,1,12,32,52,70,68,50,49,43,67,37,10,13,66,27,3,31,54,4,55,11,19,17,72,5,45,2]);
  const { choices } = reviewPosition(s, () => .5);
  expect(choices[0]).toMatchObject({ id: 18, proven: true, grade: '最佳' });
  expect(choices[0]!.lines).toHaveLength(3);
  expect(choices[0]!.tags).not.toContain('唯一胜着');
  const solved = new Map<number, 1 | .5>([[18, 1], [20, .5], [22, .5], [23, 1], [24, .5], [25, .5]]);
  const full = reviewPosition(s, () => { throw Error('已解局面不需要估计'); }, solved);
  expect(full.choices.filter(c => c.grade === '最佳').map(c => c.id)).toEqual([18, 23]);
  expect(full.choices.every(c => !c.tags.includes('唯一胜着'))).toBe(true);
});

it('跨宫试采 414，后手两处均能拿四分，只有送往满宫才能立刻获胜', () => {
  const s = replay([22,42,54,6,56,24,55,17,78,62,72,8,73,9,2,18,0,1,11,19,15,60,61,63,7,69,57,27,3,33,58,36,4,44,80,74,26,76,37,10,16,71,79,64,13,40,43,67,38,20,23,51,59,49,41,47,21,31,39,29,25], 'scoring-cross-balanced');
  const { choices } = reviewPosition(s, (_, player, pass) => {
    expect(player).toBe(1);
    return pass ? .8 : .4;
  });
  const a = choices.find(c => c.id === 65)!, b = choices.find(c => c.id === 66)!;
  expect(a).toMatchObject({ score: 1, grade: '最佳', proven: true });
  expect(a.tags).toContain('主动结算');
  expect(b).toMatchObject({ proven: false, grade: '待复核' });
  expect(b.tags).toContain('一手多线');
  expect(b.tags).not.toContain('主动结算');
  expect(choices.find(c => c.id === 70)).toMatchObject({ losingReply: 65, loss: 1, proven: true });
});
