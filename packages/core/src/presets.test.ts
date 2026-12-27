import { expect, it } from 'vitest';
import { BUILTIN_PRESETS, diffSettings, aiPresetFor, presetSettings, ruleName } from './presets';
import { gameRule as rule } from './rules';
import { checkSettings } from './settings';
import { mv } from './test/mv';

it('所有内置预设都能开局，按差异保存后读取不改变规则', () => {
  for (const preset of BUILTIN_PRESETS) {
    const values = presetSettings(preset);
    expect(aiPresetFor(values)).toBe(preset.id);
    expect(ruleName(values)).toBe(preset.name);
    expect(checkSettings(rule.settings(), values).errors).toEqual({});
    expect(rule.legal(rule.create(values), rule.grid(values)).length).toBeGreaterThan(0);
    expect({ ...rule.defaults(), ...diffSettings(values) }).toEqual(values);
  }
  expect(checkSettings(rule.settings(), {}).values).toEqual(rule.defaults());
});

it('宫内连线和跨宫连线保持各自的首步限制，指向刚填满的宫时立即结算', () => {
  const configs = ['scoring-default', 'scoring-cross-balanced'].map(id =>
    presetSettings(BUILTIN_PRESETS.find(p => p.id === id)!));
  expect(configs[0]).toMatchObject({ firstBoards: 'center', firstCells: 'side', crossWeight: 0 });
  expect(configs[1]).toMatchObject({ firstBoards: 'corner', firstCells: 'center', crossWeight: 1 });
  for (const config of configs) {
    let state = rule.create(config);
    const { grid } = state;
    const board = state.goals.crossK ? 0 : 4;
    for (const other of [4, 1, 2, 3, 0, 5, 6, 7, 8]) {
      if (other === board) continue;
      state = rule.apply(state, grid, mv(board, other));
      state = rule.apply(state, grid, mv(other, board));
    }
    state = rule.apply(state, grid, mv(board, board));
    expect(rule.outcome(state, grid)).toEqual({ kind: 'win', winner: 0 });
  }
});
