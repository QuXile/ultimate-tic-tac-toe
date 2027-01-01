import { expect, it } from 'vitest';
import { ANY_OPENING } from '../mechanics/opening';
import { presetSettings } from '../presets';
import { gameRule } from '../rules';
import { calibrationFor } from './calibration';
import { availableModels, seatIssue } from './models';
import { resolveStrategy, searchProfile, strategyStatus } from './strategy';

it('连线数领先自动匹配两路连宫策略，仍尊重手选，不套用标准规则校准', () => {
  const lead = presetSettings('standard-lead');
  for (const settings of [lead, { ...lead, ...ANY_OPENING }]) {
    const profile = searchProfile(gameRule.create(settings));
    for (const purpose of ['seat', 'rating', 'fairness', 'heatmap'] as const) {
      expect(resolveStrategy(profile, 'mcts', 'auto', purpose)?.id).toBe('line');
      expect(resolveStrategy(profile, 'minimax', 'auto', purpose)?.id).toBe('line');
    }
    expect(resolveStrategy(profile, 'mcts', 'classic')?.id).toBe('classic');
    expect(calibrationFor({ settings })).toBe(false);
  }
  const custom = searchProfile(gameRule.create({ ...lead, unavailable: 'end' }));
  expect(resolveStrategy(custom, 'mcts')?.id).toBe('classic');
  expect(resolveStrategy(custom, 'minimax')).toBeUndefined();
});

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
