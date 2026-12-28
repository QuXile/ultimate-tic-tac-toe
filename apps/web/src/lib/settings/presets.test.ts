import { expect, it } from 'vitest';
import { gameRule, resolveAiSettings, checkSettings, BUILTIN_PRESETS } from '@uttt/core';
import { activeSettings, aiPresets, currentPreset, readPresets } from './presets';

it('个人预设不能覆盖内置项，匹配时计入落子映射', () => {
  const custom = { id: 'my', name: '换向', settings: { routing: 'opposite' } };
  const presets = readPresets([{ ...custom, id: BUILTIN_PRESETS[0]!.id }, custom, custom]);
  expect(presets).toEqual([custom]);
  expect(currentPreset(presets, {})).toBeUndefined();
  expect(currentPreset(presets, custom.settings)).toEqual(custom);
});

it('棋手与建议使用同一组固定搜索量，四档可直接应用且不覆盖模型与备注', () => {
  for (const strategy of ['points', 'exclusive', 'line', 'combined'] as const) for (const ai of gameRule.ais.filter(a => a.id !== 'random')) {
    const defaults = resolveAiSettings(ai, { model: 'test', noteInfo: true });
    for (const pure of ai.id === 'gnn' ? [true, false] : [false]) {
      const levels = aiPresets(ai.settings(), defaults, { kind: strategy, kernel: 'general' }, pure);
      expect(levels.map(p => p.name)).toEqual(['初级', '中级', '高级', '极致']);
      if (!pure) expect(levels[1]!.settings).toEqual(activeSettings(ai.settings(), defaults));
      for (const { settings } of levels) {
        expect(settings['budget']).toBe('work');
        for (const key of ['timeLimitMs', 'model', 'noteInfo', 'strategy', 'minimaxStrategy']) expect(settings).not.toHaveProperty(key);
        expect(checkSettings(ai.settings(), { ...defaults, ...settings }).ok).toBe(true);
      }
    }
  }
});
