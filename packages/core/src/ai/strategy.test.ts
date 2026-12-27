import { expect, it } from 'vitest';
import { presetSettings } from '../presets';
import { gameRule } from '../rules';
import { resolveStrategy, searchProfile, strategyStatus } from './strategy';

it('按实际生效的规则匹配策略，首步限制和未使用的长度不影响选择', () => {
  const base = presetSettings('scoring-default');
  const profile = searchProfile(gameRule.create({ ...base, firstCells: 'corner', macroK: 2, crossK: 2 }));
  expect(profile).toEqual({ strategy: 'points', verified: true });
  expect(resolveStrategy(profile, 'dual')).toBe('points');
  expect(resolveStrategy(profile, 'minimax', 'classic')).toBeNull();
  expect(resolveStrategy(profile, 'mcts', 'line')).toBeNull();
  expect(resolveStrategy(profile, 'mcts', 'classic')).toBe('classic');
});

it('规则未验证时只自动启用经典模拟。手动选择的评估仍须与规则兼容', () => {
  const profile = searchProfile(gameRule.create({ limit: 17, ranking: 'territory,local' }));
  expect(profile).toEqual({ strategy: 'combined', verified: false });
  expect(resolveStrategy(profile, 'mcts')).toBe('classic');
  for (const family of ['minimax', 'dual'] as const) {
    expect(resolveStrategy(profile, family)).toBeNull();
    expect(strategyStatus(profile, family, 'combined')).toBe('untested');
    expect(resolveStrategy(profile, family, 'combined')).toBe('combined');
    expect(strategyStatus(profile, family, 'line')).toBe('incompatible');
  }
});
