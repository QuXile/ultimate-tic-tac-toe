import { expect, it } from 'vitest';
import {
  AI_LEVELS, BUILTIN_PRESETS, supportsModelPreset, createArchive, levelSettings, loadArchive, matchConfig, resolveAiSettings, saveArchive, presetSettings, gameRule as rule,
} from '@uttt/core';
import { resolveModel, resolveEvaluation } from '@uttt/core';
import { matchIssue, modelsFor, seatIssue, selectSeatModel } from './catalog';
import { matchesGraph } from './loader';

it('导入模型只提供图接口能表达的内置玩法', () => {
  expect(BUILTIN_PRESETS.filter(supportsModelPreset).map(p => p.id))
    .toEqual(['standard-default', 'standard-balanced', 'scoring-default', 'scoring-cross-balanced']);
});

it('两个标准开局共用模型声明，连线数领先不使用标准模型', () => {
  const model = { id: 'optimized', name: '双头', verified: ['standard-balanced'], experimental: [] };
  for (const id of ['standard-default', 'standard-balanced']) {
    expect(resolveModel(modelsFor(presetSettings(id), [model]))?.id).toBe(model.id);
  }
  expect(modelsFor(presetSettings('standard-lead'), [model]).available).toEqual([]);
});

it('仅调整首步时可用模型、排序与验证状态不变，改变映射或结算条件需另行支持，异机读档保留模型选择', () => {
  const local = { id: 'std', name: '标准', verified: ['standard-default'], experimental: [] };
  const shared = { id: 'all', name: '实验', verified: [], experimental: [rule.meta.id] };
  const list = (settings: object) => modelsFor({ ...rule.defaults(), ...settings }, [shared, local]);
  const normal = list({ k: 3 });
  expect(normal.available.map(m => [m.id, m.verified])).toEqual([['std', true], ['all', false]]);
  for (const settings of [{ firstBoards: 'side' }, { firstCells: 'center' }, { firstBoards: 'edge', firstCells: 'corner' }, { firstCells: '3x3:0,128,0,0,0,0,0,0,1' }]) {
    expect(list(settings)).toEqual(normal);
  }
  for (const settings of [{ routing: 'opposite' }, { unavailable: 'end' }]) {
    expect(list(settings).unsupported.map(m => m.id)).toEqual(['std']);
  }
  for (const settings of [{ ownership: 'last' }, { banX: 'owned' }, { banO: 'never' }, { ranking: 'territory' }]) {
    expect(list(settings).available).toEqual([]);
  }
  const ai = rule.ais.find(a => a.id === 'gnn')!;
  const seat = { kind: 'ai', aiId: ai.id, settings: resolveAiSettings(ai, { model: local.id }) } as const;
  const config = matchConfig(rule, rule.defaults(), [seat, { kind: 'human' }]);
  const { seats } = loadArchive(rule, saveArchive(createArchive(config))).config;
  expect(seats[0]).toEqual(seat);
  expect(matchIssue(seats, normal)).toBeNull();
  expect(matchIssue(seats, modelsFor(config.settings, []))).toMatchObject({ player: 0, message: expect.stringContaining('未安装') });
});

it('切换到纯价值模型时同步切换为搜索，旧的直接选点参数不能绕过座位校验', () => {
  const model = { name: '标准', verified: ['standard-default'], experimental: [] };
  const list = modelsFor(rule.defaults(), [
    { ...model, id: 'value', heads: 'value' }, { ...model, id: 'both' },
  ]);
  expect(list.available.map(m => m.heads)).toEqual(['value', 'dual']);
  expect(selectSeatModel({}, list)['model']).toBe('auto');
  expect(resolveModel(list)?.id).toBe('both');
  expect(resolveEvaluation({ neural: { model: 'auto', mode: 'value', visits: 1, exploration: 1.5 },
    playouts: 0, timeLimitMs: 0 }, list, 'heatmap').neural?.model).toBe('value');
  expect(resolveModel({ ...list, available: list.available.map(m => ({ ...m, verified: false })) })).toBeUndefined();
  expect(selectSeatModel({ model: 'missing' }, list)['model']).toBe('missing');
  expect(selectSeatModel({ model: 'value' }, list)['model']).toBe('value');
  expect(resolveModel({ ...list, available: [list.available[0]!, { ...list.available[1]!, verified: false }] })?.id).toBe('value');
  const direct = { model: 'both', mode: 'policy', visits: 32 };
  const seat = { kind: 'ai', aiId: 'gnn', settings: direct } as const;
  expect(seatIssue(seat, list)).toBeNull();
  expect(seatIssue({ ...seat, settings: { ...direct, model: 'value' } }, list)).toContain('不支持直接选点');
  const switched = selectSeatModel(direct, list, 'value');
  expect(switched).toEqual({ model: 'value', mode: 'puct', visits: 32 });
  expect(seatIssue({ ...seat, settings: switched }, list)).toBeNull();
});

it.each(['standard-default', 'scoring-default', 'scoring-cross-balanced'])('%s 切换模型时保持四档棋力，不覆盖自定搜索量', id => {
  const spec = { name: '内置', verified: [id], experimental: [] };
  const list = modelsFor(presetSettings(id), [{ ...spec, id: 'pure', heads: 'value' }, { ...spec, id: 'both' }]);
  const switched = modelsFor(presetSettings(id), [{ ...spec, id: 'pure', heads: 'value', verified: [] }, { ...spec, id: 'both' }]);
  for (const grade of AI_LEVELS) {
    const dual = { model: 'both', ...levelSettings(grade, list.profile, 'dual'), noteInfo: true };
    const pure = selectSeatModel(dual, list, 'pure');
    expect(pure).toEqual({ model: 'pure', ...levelSettings(grade, list.profile, 'value'), noteInfo: true });
    expect(selectSeatModel(pure, list, 'both')).toEqual(dual);
    expect(selectSeatModel(pure, switched, 'both')).toEqual(dual);
    expect(selectSeatModel({ ...pure, visits: 73 }, switched, 'both')['visits']).toBe(73);
  }
});

it('仅纯价值模型可以省略格索引，模型输出必须符合清单声明', () => {
  const value = { inputNames: ['nodes', 'edges'], outputNames: ['wdl'] };
  const withCells = { ...value, inputNames: [...value.inputNames, 'cells'] };
  const dual = { ...withCells, outputNames: ['policy', 'wdl'] };
  expect(matchesGraph(value, 'value')).toBe(true);
  expect(matchesGraph(withCells, 'value')).toBe(true);
  expect(matchesGraph(withCells, 'dual')).toBe(false);
  expect(matchesGraph(dual, 'dual')).toBe(true);
  expect(matchesGraph(dual, 'value')).toBe(false);
  expect(matchesGraph({ ...dual, inputNames: value.inputNames }, 'dual')).toBe(false);
});
