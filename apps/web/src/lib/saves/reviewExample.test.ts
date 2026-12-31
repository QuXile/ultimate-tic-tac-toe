import { expect, it } from 'vitest';
import { branchLength, branchOutcome, gameRule, loadArchive } from '@uttt/core';
import { alternativeBranches } from '../decide/review';
import { reviewExample } from './reviewExample';

it('复盘示例按当前存档格式导入，能从第 41 步的分歧重放到后手胜与和棋', () => {
  const archive = loadArchive(gameRule, reviewExample());
  const grid = gameRule.grid(archive.config.settings);
  expect(archive.cursor).toBe(41);
  expect(branchLength(archive)).toBe(52);
  expect(archive.levels.some(l => l.options.some(o => o.thinkingMs !== undefined))).toBe(false);
  expect(branchOutcome(gameRule, archive, grid)).toEqual({ kind: 'win', winner: 1 });
  const alternatives = alternativeBranches(archive, archive.cursor);
  expect(alternatives).toEqual([{ name: '1-1', move: '二宫二格' }]);
  const other = { ...archive, branch: alternatives[0]!.name };
  expect(branchLength(other)).toBe(60);
  expect(branchOutcome(gameRule, other, grid)).toEqual({ kind: 'draw' });
});
