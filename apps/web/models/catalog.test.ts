import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  AI_LEVELS, ANY_OPENING, BUILTIN_PRESETS, builtinPredictor, createArchive, gameRule as rule, graphEncoder, levelSettings, loadArchive,
  matchConfig, matchIssues, presetSettings, resolveAiSettings, resolveEvaluation, resolveModel, saveArchive, supportsModelPreset,
} from '@uttt/core';
import { matchIssue, modelsFor, seatIssue, selectSeatModel } from './catalog';
import { matchesGraph } from './loader';
import { define, runtimeDefines } from './build';
import { parseManifest } from './manifest';
import archive from './builtin/archive.json' with { type: 'json' };
import type { Model } from './catalog';
import graph from '@uttt/core/graph.json' with { type: 'json' };

it('训练规则绑定到游戏的真实图尺寸，导出资产与随包清单的适用范围相符', () => {
  const catalog: Model[] = JSON.parse(runtimeDefines.__UTTT_MODELS__);
  const info: Record<string, Model> = JSON.parse(runtimeDefines.__UTTT_MODEL_DETAILS__);
  for (const spec of Object.values(graph.rules)) {
    const root = rule.create(presetSettings(spec.preset));
    const input = graphEncoder(root)(root, rule.legal(root, root.grid));
    expect(input.nodes.length).toBe(spec.nodes * graph.width);
    expect(input.edges.length).toBe(spec.edges * 3);
  }
  for (const m of catalog) {
    const family = info[m.id]?.asset?.split('/')[0] as keyof typeof graph.rules;
    expect([...m.verified, ...m.experimental]).toContain(graph.rules[family].preset);
  }
});

it('合法着推理复用隔离返回数组、全局特征与指引拓扑', async () => {
  const id = 'cross-lines-jan2-joint5';
  const layout = JSON.parse(runtimeDefines.__UTTT_MODEL_LAYOUTS__)[id];
  const bytes = readFileSync(new URL(`./builtin/${id}.onnx`, import.meta.url));
  const create = () => builtinPredictor(bytes, layout, true)!;
  const predict = create();
  const settings = presetSettings('scoring-cross-balanced');
  const root = rule.create(settings);
  const state = rule.apply(root, root.grid, rule.legal(root, root.grid)[0]!);
  const legal = rule.legal(state, state.grid);
  const input = graphEncoder(root)(state, legal);
  const expected = await create()(input, 'legal');
  const first = await predict(input, 'legal');
  first.policy!.fill(0);
  first.wdl.fill(0);
  expect(await predict(input, 'legal')).toEqual(expected);

  const changed = { ...input, nodes: input.nodes.slice() };
  changed.nodes[changed.nodes.length - 27] = 1;
  const edges = graphEncoder(rule.create({ ...settings, routing: 'opposite' }))(state, legal).edges;
  for (const graph of [changed, { ...input, edges }]) {
    const target = await create()(graph, 'legal');
    expect(target).not.toEqual(expected);
    expect(await predict(graph, 'legal')).toEqual(target);
    expect(await predict(input, 'legal')).toEqual(expected);
  }
});

it('随包模型、详情和加速索引排除归档，离线评测和旧存档保留原编号', () => {
  const all: Model[] = JSON.parse(define.__UTTT_MODELS__);
  const bundled: Model[] = JSON.parse(runtimeDefines.__UTTT_MODELS__);
  const ids = bundled.map(m => m.id);
  expect(new Set(archive.models.map(m => m.asset)).size).toBe(archive.models.length);
  expect(ids).toEqual([
    'standard-dual-m11', 'standard-dual-m10-compact', 'scoring-dual-m6-next', 'scoring-dual-m6-compact',
    'cross-lines-jan2-joint5', 'line-lead-january-half-value-001',
  ]);
  expect(Object.keys(JSON.parse(runtimeDefines.__UTTT_MODEL_DETAILS__))).toEqual(ids);
  expect(bundled.every(m => m.symmetric)).toBe(true);
  const layouts = JSON.parse(runtimeDefines.__UTTT_MODEL_LAYOUTS__);
  expect(Object.keys(layouts)).toEqual(ids);
  expect(layouts['scoring-dual-m6-next'].kernel).toBe('local-full');
  expect(layouts['cross-lines-jan2-joint5'].kernel).toBe('cross-full');
  expect(layouts['line-lead-january-half-value-001'].kernel).toBe('lead-full');
  for (const entry of archive.models) expect(ids).toContain(entry.replacement);
  const history = all.filter(m => !ids.includes(m.id));
  expect(history).toHaveLength(10);
  expect(history.map(m => m.id)).toEqual(expect.arrayContaining([
    'scoring-dual-m6', 'cross-lines-selfplay-002', 'line-lead-candidate-001',
  ]));
  for (const model of history) {
    const archived = archive.models.find(m => m.asset === model.asset)!;
    expect(model).toMatchObject({
      id: archived.id, archived: true, sha256: archived.sha256, archiveReason: archived.reason, replacement: archived.replacement,
    });
    const settings = presetSettings(model.verified[0]!);
    const list = modelsFor(settings, [model]);
    const installed = modelsFor(settings, bundled);
    for (const purpose of ['seat', 'rating', 'fairness', 'heatmap'] as const) {
      expect(resolveModel(list, 'auto', purpose)).toBeUndefined();
      expect(resolveModel(list, model.id, purpose)?.verified).toBe(true);
      expect(resolveModel(installed, 'auto', purpose)?.id).toBe(archived.replacement);
    }
    const ai = rule.ais.find(a => a.id === 'gnn')!;
    const seat = { kind: 'ai', aiId: ai.id, settings: resolveAiSettings(ai, { model: model.id, mode: 'puct' }) } as const;
    const config = matchConfig(rule, settings, [seat, { kind: 'human' }]);
    const restored = loadArchive(rule, saveArchive(createArchive(config)));
    expect(restored.config.seats[0]).toEqual(seat);
    expect(matchIssue(restored.config.seats, installed)).toMatchObject({ player: 0, message: expect.stringContaining('未找到所选模型') });
    expect(matchIssue(restored.config.seats, list)).toBeNull();
    const [external] = parseManifest(JSON.stringify({ graph: 1, models: [model] }));
    expect(external?.archived).toBeUndefined();
    expect(external?.symmetric).toBe(false);
  }
});

it('导入模型只提供图接口能表达的内置玩法', () => {
  expect(BUILTIN_PRESETS.filter(supportsModelPreset).map(p => p.id))
    .toEqual(['standard-default', 'standard-balanced', 'scoring-default', 'scoring-cross-balanced', 'standard-lead']);
});

it.each([
  ['scoring-default', 'scoring-dual-m6-next'],
  ['scoring-cross-balanced', 'cross-lines-jan2-joint5'],
  ['standard-lead', 'line-lead-january-half-value-001'],
] as const)('%s 的自动匹配覆盖自定首步，专用模型不参与标准规则匹配', (id, expected) => {
  const preset = presetSettings(id);
  const catalog: Model[] = JSON.parse(runtimeDefines.__UTTT_MODELS__);
  for (const settings of [preset, { ...preset, ...ANY_OPENING }]) {
    const list = modelsFor(settings, catalog);
    for (const purpose of ['seat', 'rating', 'fairness', 'heatmap'] as const)
      expect(resolveModel(list, 'auto', purpose)?.id).toBe(expected);
  }
  expect(modelsFor(rule.defaults(), catalog).available.some(m => m.id === expected)).toBe(false);
});

it('两个标准开局共用模型声明，连线争宫不使用标准模型', () => {
  const model = { id: 'optimized', name: '双头', verified: ['standard-balanced'], experimental: [] };
  for (const id of ['standard-default', 'standard-balanced']) {
    expect(resolveModel(modelsFor(presetSettings(id), [model]))?.id).toBe(model.id);
  }
  const lead = presetSettings('standard-lead');
  const trial = { ...model, id: 'trial', verified: [], experimental: ['standard-lead'] };
  const list = modelsFor(lead, [{ ...model, experimental: [rule.meta.id] }, trial]);
  expect(list.available.map(m => m.id)).toEqual(['trial']);
  expect(resolveModel(list)).toBeUndefined();
  expect(modelsFor({ ...lead, unavailable: 'end' }, [trial]).available).toEqual([]);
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
  expect(matchIssues([seat, seat], modelsFor(config.settings, []))).toMatchObject([
    { player: 0, message: expect.stringContaining('先手') }, { player: 1, message: expect.stringContaining('后手') },
  ]);
});

it('切换到纯价值模型时同步切换为搜索，旧的直接选点参数不能绕过座位校验', () => {
  const model = { name: '标准', verified: ['standard-default'], experimental: [] };
  const list = modelsFor(rule.defaults(), [
    { ...model, id: 'value', heads: 'value' }, { ...model, id: 'both' },
  ]);
  expect(list.available.map(m => m.heads)).toEqual(['value', 'dual']);
  expect(selectSeatModel({}, list)['model']).toBe('auto');
  expect(resolveModel(list)?.id).toBe('both');
  const budget = { neural: { model: 'auto', mode: 'verify', visits: 16, exploration: 0 },
    playouts: 2, timeLimitMs: 0 } as const;
  expect(resolveEvaluation(budget, list, 'heatmap').neural).toMatchObject({ model: 'value', exploration: .45 });
  expect(resolveEvaluation({ ...budget, neural: { ...budget.neural, exploration: .8 } }, list, 'fairness').neural)
    .toMatchObject({ model: 'value', exploration: .8 });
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

it.each(['standard-default', 'scoring-default', 'scoring-cross-balanced', 'standard-lead'])('%s 切换模型时保持四档棋力，不覆盖自定搜索量', id => {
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
