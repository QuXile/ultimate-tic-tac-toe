import { expect, it } from 'vitest';
import { gameRule, presetSettings } from '@uttt/core';
import { previewMove } from '../board/preview';
import { ruleOverview } from './ruleOverview';

it('预设摘要显示生效的连线长度，并保留自定义首步范围和落子指向', () => {
  const settings = presetSettings('standard-default');
  const standard = ruleOverview(settings);
  const same = ruleOverview({ ...settings, k: 3, macroK: 3, routing: '3x3:1,2,3,4,5,6,7,8,9' });
  expect(standard.lines).toBe(same.lines);
  const custom = ruleOverview({ ...settings, firstCells: '3x3:0,0,0,0,6,0,0,0,0', routing: '3x3:3,2,3,4,5,6,7,8,9' });
  expect(custom.masks).toEqual([0, 0, 0, 0, 6, 0, 0, 0, 0]);
  expect(custom.state.routes[0]).toBe(2);
});

it('预设的限手说明与落子预览的结算时机一致，预览不改变起点', () => {
  const { grid, state, finish } = ruleOverview({ ...presetSettings('scoring-default'), limit: 2 });
  expect(finish).toContain('满 2 手');
  const moves = gameRule.legal(state, grid);
  const first = previewMove(state, moves[0]!);
  expect(first.targets).toEqual(new Set([moves[0]!.cell]));
  const second = previewMove(first.next, gameRule.legal(first.next, grid)[0]!);
  expect(second.targets.size).toBe(0);
  expect(second.next.settled).toBeTruthy();
  expect(gameRule.legal(state, grid)).toEqual(moves);
  expect(state.ply).toBe(0);
});
