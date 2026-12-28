import { expect, it } from 'vitest';
import { presetSettings } from '../presets';
import { gameRule } from '../rules';
import { calibrationFor } from './calibration';
import { availableModels, seatIssue } from './models';
import { resolveStrategy, searchProfile, strategyStatus } from './strategy';

it('首步限制和未使用的长度不改变适用策略，校准只跟对应的模拟策略走', () => {
  const settings = { ...presetSettings('scoring-default'), firstCells: 'corner', macroK: 2, crossK: 2 };
  const profile = searchProfile(gameRule.create(settings));
  expect(profile).toEqual({ kind: 'points', kernel: 'scoring', preset: 'scoring-default' });
  expect(resolveStrategy(profile, 'mcts')?.name).not.toBe(resolveStrategy(profile, 'minimax')?.name);
  expect(resolveStrategy(profile, 'minimax', 'classic')).toBeUndefined();
  expect(resolveStrategy(profile, 'mcts', 'line')).toBeUndefined();
  expect(calibrationFor({ settings })).toBe('scoring');
  for (const id of ['classic', 'line']) expect(calibrationFor({ settings }, id)).toBe(false);
});

it('自定义规则只自动启用经典模拟。混合决策分别检查和传递两种策略', async () => {
  const settings = { ...gameRule.defaults(), limit: 17, ranking: 'territory,local' };
  const list = availableModels(settings, []);
  const { profile } = list;
  expect(profile.kind).toBe('combined');
  expect(resolveStrategy(profile, 'mcts')?.id).toBe('classic');
  expect(resolveStrategy(profile, 'minimax')).toBeUndefined();
  const search = resolveStrategy(profile, 'minimax', 'combined')!;
  expect(strategyStatus(profile, search)).toBe('untested');
  const dual = gameRule.ais.find(a => a.id === 'dual')!;
  const seat = { kind: 'ai', aiId: dual.id, settings: { strategy: 'classic', minimaxStrategy: search.id } } as const;
  expect(seatIssue(seat, list)).toBeNull();
  expect(seatIssue({ ...seat, settings: { ...seat.settings, minimaxStrategy: 'line' } }, list)).toContain('Minimax');
  expect(seatIssue({ ...seat, settings: { ...seat.settings, strategy: 'points' } }, list)).toContain('MCTS');
  const calls: unknown[] = [];
  const s = gameRule.create(settings);
  const move = gameRule.legal(s, s.grid)[0]!;
  await dual.create(seat.settings, { run: async req => {
    calls.push([req.aiId, req.settings['strategy']]);
    return move;
  } }).selectMove(s, s.current);
  expect(calls).toEqual([['mcts', 'classic'], ['minimax', 'combined']]);
});
