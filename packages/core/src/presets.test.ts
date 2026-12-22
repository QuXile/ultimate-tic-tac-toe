import { expect, it } from 'vitest';
import { BUILTIN_PRESETS, diffSettings, presetSettings } from './presets';
import { RULES, ruleById } from './rules';
import { checkSettings } from './settings';

it('所有内置预设都能开局，按差异保存后读取不改变规则', () => {
  for (const preset of BUILTIN_PRESETS) {
    const rule = ruleById(preset.ruleId);
    const values = presetSettings(rule, preset);
    expect(checkSettings(rule.settings(), values).errors).toEqual({});
    expect(rule.legal(rule.create(values), rule.grid(values)).length).toBeGreaterThan(0);
    expect({ ...rule.defaults(), ...diffSettings(rule, values) }).toEqual(values);
  }
  for (const rule of RULES) {
    const defaults = checkSettings(rule.settings(), {});
    expect(defaults.values).toEqual(rule.defaults());
    expect(defaults.ok).toBe(true);
  }
});
