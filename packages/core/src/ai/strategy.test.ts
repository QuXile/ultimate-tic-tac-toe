import { expect, it } from 'vitest';
import { ANY_OPENING } from '../mechanics/opening';
import { BUILTIN_PRESETS, presetSettings } from '../presets';
import { gameRule } from '../rules';
import { calibrationFor } from './calibration';
import { availableModels, seatIssue } from './models';
import { MCTS_FEATURES as flags, searchPlan, searchProfile } from './strategy';
import { search } from './wasm';

it('首步变体沿用同一套专项估值和校准，经典模拟关闭所有偏好', () => {
  for (const preset of BUILTIN_PRESETS) {
    const settings = presetSettings(preset);
    const profile = searchProfile(gameRule.create(settings));
    expect(searchProfile(gameRule.create({ ...settings, ...ANY_OPENING }))).toEqual(profile);
    expect(searchPlan(profile, 'minimax').mode).toBe('auto');
    expect(calibrationFor({ settings })).toBe(profile.preset === 'standard-default' ? 'standard'
      : profile.preset === 'scoring-default' ? 'scoring' : false);
    expect(searchPlan(profile, 'mcts', 'classic')).toMatchObject({ features: 0, calibration: false });
  }
});

it('按实际规则和用途选择模拟，评估不混用逐手的分差回传', () => {
  const cases = [
    [presetSettings('standard-default'), flags.standard | flags.free | flags.tactics],
    [presetSettings('standard-lead'), flags.lead | flags.free | flags.tactics],
    [presetSettings('scoring-default'), flags.points | flags.tactics | flags.margin],
    [presetSettings('scoring-cross-balanced'), flags.cross | flags.margin],
    [{ ...presetSettings('scoring-cross-balanced'), routing: 'flipY' }, flags.margin],
    [{ ...gameRule.defaults(), cols: 4, rows: 4, k: 4 }, flags.root | flags.free | flags.tactics],
  ] as const;
  for (const [settings, choice] of cases) {
    const profile = searchProfile(gameRule.create(settings));
    expect(searchPlan(profile, 'mcts').features).toBe(choice | flags.filter);
    expect(searchPlan(profile, 'mcts', 'auto', true).features).toBe((choice & ~flags.margin) | flags.adaptive | flags.filter);
  }
});

it('历史与自定义玩法可自动模拟，旧策略编号无法绕过 Minimax 的界面和引擎限制', () => {
  const historical = ['standard-cancel', 'conquest-default', 'conquest-retake', 'conquest-first',
    'scoring-exclusive', 'line-points', 'territory-sprint'].map(presetSettings);
  for (const settings of [...historical, { ...gameRule.defaults(), cols: 4 },
    { ...gameRule.defaults(), routing: 'flipY' }, { ...presetSettings('scoring-cross-balanced'), ranking: 'score' }]) {
    const list = availableModels(settings, []);
    const seat = { kind: 'ai', aiId: 'minimax', settings: { strategy: list.profile.kind } } as const;
    expect(seatIssue(seat, list)).toContain('不支持 Minimax');
    expect(searchPlan(list.profile, 'mcts')).toMatchObject({ mode: 'auto', calibration: false });
    expect(() => search(gameRule.create(settings), 'minimax', 1, undefined, 0, 0, 0, undefined, 0, undefined, 'classic'))
      .toThrow('不支持 Minimax');
  }
});
