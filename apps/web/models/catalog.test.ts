import { expect, it } from 'vitest';
import {
  createArchive, loadArchive, matchConfig, resolveAiSettings, saveArchive, standardRule as rule,
} from '@uttt/core';
import { matchIssue, modelsFor, seatIssue, selectSeatModel } from './catalog';
import { matchesGraph } from './loader';

it('仅等价开局算已验证，自定义映射须单独开放实验支持，异机读档保留模型选择', () => {
  const local = { id: 'std', name: '标准', verified: ['standard-default'], experimental: [] };
  const shared = { id: 'all', name: '实验', verified: [], experimental: [rule.meta.id] };
  const list = (settings: object) => modelsFor(rule.meta.id, { ...rule.defaults(), ...settings }, [shared, local]);
  const normal = list({ k: 3 });
  expect(normal.available.map(m => [m.id, m.verified])).toEqual([['std', true], ['all', false]]);
  for (const settings of [{ routing: 'opposite' }, { firstCells: 'center' }, { lockRoute: 'end' }]) {
    expect(list(settings).unsupported).toEqual(['std']);
  }
  const ai = rule.ais.find(a => a.id === 'gnn')!;
  const seat = { kind: 'ai', aiId: ai.id, settings: resolveAiSettings(ai, { model: local.id }) } as const;
  const config = matchConfig(rule, rule.defaults(), [seat, { kind: 'human' }]);
  const { seats } = loadArchive(rule, saveArchive(createArchive(config))).config;
  expect(seats[0]).toEqual(seat);
  expect(matchIssue(seats, normal)).toBeNull();
  expect(matchIssue(seats, modelsFor(rule.meta.id, config.settings, []))).toContain('未安装');
});

it('切换到纯价值模型时同步切换为搜索，旧的直接选点参数不能绕过座位校验', () => {
  const model = { name: '标准', verified: ['standard-default'], experimental: [] };
  const list = modelsFor(rule.meta.id, rule.defaults(), [
    { ...model, id: 'value', heads: 'value' }, { ...model, id: 'both' },
  ]);
  expect(list.available.map(m => m.heads)).toEqual(['value', 'dual']);
  const direct = { model: 'both', mode: 'policy', visits: 32 };
  const seat = { kind: 'ai', aiId: 'gnn', settings: direct } as const;
  expect(seatIssue(seat, list)).toBeNull();
  expect(seatIssue({ ...seat, settings: { ...direct, model: 'value' } }, list)).toContain('不支持直接选点');
  const switched = selectSeatModel(direct, list, 'value');
  expect(switched).toEqual({ model: 'value', mode: 'puct', visits: 32 });
  expect(seatIssue({ ...seat, settings: switched }, list)).toBeNull();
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
