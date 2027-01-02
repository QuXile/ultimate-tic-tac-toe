import { expect, it } from 'vitest';
import { availableModels, gameRule } from '@uttt/core';
import { choiceIssue, initialChoice } from './library';

it('不可用原因只对应所选算法，并能区分房间缺少模型与规则无法表示', () => {
  const missing = availableModels({ ...gameRule.defaults(), routing: 'opposite' }, []);
  for (const id of ['mcts', 'random', 'human']) expect(choiceIssue(id, missing)).toBeNull();
  expect(choiceIssue('minimax', missing)).toContain('Minimax');
  expect(choiceIssue('gnn', missing, true)).toContain('房间');
  const incompatible = availableModels({ ...gameRule.defaults(), ownership: 'last' }, []);
  expect(choiceIssue('gnn', incompatible)).toContain('无法表示');
});

it('切换到网络时，缺失和试用模型需重新选择，即使另有已验证模型', () => {
  const list = availableModels(gameRule.defaults(), [
    { id: 'std', name: '标准', verified: ['standard-default'], experimental: [] },
    { id: 'trial', name: '试用', verified: [], experimental: ['standard-default'] },
  ]);
  for (const purpose of ['seat', 'rating'] as const) {
    expect(initialChoice(list, 'auto', purpose)).toBe('auto');
    expect(initialChoice(list, 'std', purpose)).toBe('std');
    expect(initialChoice(list, 'missing', purpose)).toBe('');
    expect(initialChoice(list, 'trial', purpose)).toBe('');
  }
});
