import { expect, it } from 'vitest';
import { BUILTIN_PRESETS, diffSettings, aiPresetFor, presetSettings, ruleName } from './presets';
import { createRng } from './rng';
import { ANY_OPENING } from './mechanics/opening';
import { symmetricPositions } from './mechanics/symmetry';
import { resolveStrategy, searchProfile } from './ai/strategy';
import { gameRule as rule } from './rules';
import { checkSettings } from './settings';
import { mv } from './test/mv';

it('所有内置预设都能开局，按差异保存后读取不改变规则', () => {
  for (const preset of BUILTIN_PRESETS) {
    const values = presetSettings(preset);
    expect(aiPresetFor(values)).toBe(preset.id === 'standard-balanced' ? 'standard-default' : preset.id);
    expect(ruleName(values)).toBe(preset.name);
    expect(checkSettings(rule.settings(), values).errors).toEqual({});
    expect(rule.legal(rule.create(values), rule.grid(values)).length).toBeGreaterThan(0);
    expect({ ...rule.defaults(), ...diffSettings(values) }).toEqual(values);
  }
  expect(checkSettings(rule.settings(), {}).values).toEqual(rule.defaults());
});

it('标准规则仍为不限首步的默认值，其他四套预设分别允许整组等价落点', () => {
  expect(BUILTIN_PRESETS.map(p => p.id)).toEqual([
    'standard-default', 'standard-balanced', 'scoring-default', 'scoring-cross-balanced', 'standard-lead',
  ]);
  expect(rule.defaults()).toEqual(presetSettings('standard-default'));
  const start = rule.create(rule.defaults());
  expect(rule.legal(start, start.grid)).toHaveLength(81);
  const openings = [
    ['standard-balanced', 1, 4], ['scoring-default', 1, 1], ['scoring-cross-balanced', 1, 0], ['standard-lead', 1, 3],
  ] as const;
  for (const [id, board, cell] of openings) {
    const state = rule.create(presetSettings(id));
    const ids = rule.legal(state, state.grid).map(m => m.board * state.grid.cells + m.cell);
    expect(new Set(ids)).toEqual(new Set(symmetricPositions(state.grid, board, cell)));
  }
  expect(aiPresetFor(presetSettings('conquest-default'))).toBe('conquest-default');
});

it('连线数领先允许追平和易主，全盘连宫优先，其次比较归属宫数，仍相同才和棋', () => {
  const start = rule.create(presetSettings('standard-lead'));
  const profile = searchProfile(start);
  expect(resolveStrategy(profile, 'mcts')?.id).toBe('classic');
  expect(resolveStrategy(profile, 'minimax')).toBeUndefined();
  for (const [seed, decision, result] of [[22, 'territory', 'win'], [90, 'macro', 'win'], [228, null, 'draw']] as const) {
    const rng = createRng(seed);
    let s = start, released = false, changed = false;
    const owners = [...s.owners];
    while (!s.settled) {
      const legal = rule.legal(s, s.grid);
      const move = legal[rng.int(legal.length)]!;
      const prior = s.owners[move.board];
      s = rule.apply(s, s.grid, move);
      const owner = s.owners[move.board];
      if (owner == null) released ||= prior != null;
      else {
        changed ||= owners[move.board] != null && owners[move.board] !== owner;
        owners[move.board] = owner;
      }
    }
    expect(released && changed).toBe(true);
    expect(s.decision).toBe(decision);
    expect(rule.outcome(s, s.grid)).toEqual(result === 'win' ? { kind: 'win', winner: 0 } : { kind: 'draw' });
  }
});

it('宫内与宫间计分指向刚填满的宫时立即结算', () => {
  const configs = ['scoring-default', 'scoring-cross-balanced'].map(id => ({ ...presetSettings(id), ...ANY_OPENING }));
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
