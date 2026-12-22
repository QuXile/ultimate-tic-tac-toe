import { expect, it } from 'vitest';
import { BUILTIN_PRESETS } from '@uttt/core';
import { currentPreset, readPresets } from './presets';

it('个人预设不能覆盖内置项，匹配时计入落子映射', () => {
  const custom = { id: 'my', name: '换向', settings: { routing: 'opposite' } };
  const presets = readPresets([{ ...custom, id: BUILTIN_PRESETS[0]!.id }, custom, custom]);
  expect(presets).toEqual([custom]);
  expect(currentPreset(presets, {})).toBeUndefined();
  expect(currentPreset(presets, custom.settings)).toEqual(custom);
});
