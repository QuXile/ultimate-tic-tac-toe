import assert from 'node:assert/strict';
import graph from './graph.json' with { type: 'json' };
import defaults from './teachers.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { nativeFiles } from './native.mjs';
import { reference } from './reference.mjs';

export const { goals, budget, minimaxChance } = defaults.standard;

// 每二十局按份额的中点交错安排。五组复弈轮流推进，每组共二十局。
export function schedule(goals, tactics) {
  const rounds = Object.values(goals).reduce((n, v) => n + v) / 20;
  const cycle = Object.entries(goals).flatMap(([kind, goal]) => {
    const count = goal / rounds;
    return Array.from({ length: count }, (_, n) => ({ kind, count, n, at: (n + .5) / count }));
  }).sort((a, b) => a.at - b.at);
  return index => {
    const { kind, count, n } = cycle[index % cycle.length];
    const rank = Math.floor(index / cycle.length) * count + n;
    if (kind === 'tactical' && tactics) return { kind, rank, tactic: tactics[rank % tactics.length] };
    if (kind !== 'repeat') return { kind, rank };
    return { kind, rank, repeatGroup: Math.floor(rank / 100) * 5 + rank % 5, repeatIndex: Math.floor(rank / 5) % 20 };
  };
}

export function configuration(source, core, backend) {
  assert(backend === 'wasm' || backend === 'native');
  const hash = createHash('sha256').update(source);
  for (const name of ['reference.mjs', 'corpus.mjs', 'sample.mjs', 'strata.mjs', ...(backend === 'native' ? nativeFiles : [])]) {
    hash.update(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  }
  return {
    version: 1, rule: graph.rules.standard.corpus, settings: core.gameRule.defaults(), graph: graph.version,
    backend, engine: hash.digest('hex'), seed: 126210000, goals, budget,
    engines: ['minimax', 'mcts'], minimaxChance, temperature: 0, exploration: 0.56,
  };
}

export function configureBatch(plan, { games, seed, budget, minimaxChance = plan.minimaxChance }) {
  assert(Number.isSafeInteger(games) && games > 0 && !(games % 1000), '分层总局数须为 1000 的倍数');
  assert(Number.isSafeInteger(seed) && seed >= 0 && seed + games < 2 ** 32, '无效采样种子');
  const goals = Object.fromEntries(Object.entries(plan.goals).map(([k, v]) => [k, v * games / 100000]));
  if (budget) {
    for (const phase of [budget, budget.late]) {
      assert(Number.isInteger(phase.depth) && phase.depth > 0 && Number.isInteger(phase.iterations) && phase.iterations > 0);
    }
    assert(Number.isInteger(budget.after) && budget.after >= 0);
  }
  if (minimaxChance !== plan.minimaxChance) {
    assert(['cross', 'line'].includes(plan.strategy) && Number.isFinite(minimaxChance) && minimaxChance >= 0 && minimaxChance <= 1,
      '宫间连线和连线数领先采集可自定 Minimax 比例，范围 0 至 1');
  }
  return { ...plan, version: 2, seed, goals, minimaxChance, budget: budget ?? plan.budget };
}

export function verifyCurrent(plan, expected, replay) {
  if (plan.version === 2) {
    expected = configureBatch(expected, { ...plan, games: Object.values(plan.goals).reduce((a, b) => a + b) });
    if (replay) expected.engine = plan.engine;
  }
  assert.deepEqual(plan, expected, '棋规、引擎、采样或预算不匹配');
}

// 允许同色棋子交换次序。第六手决定下一宫，需与盘面一起变换。
export function openingKey(maps, moves) {
  const six = moves.slice(0, 6);
  return maps.map(map => {
    const cells = six.map(i => map[i]);
    return [0, 1].map(p => cells.filter((_, j) => j % 2 === p).sort((a, b) => a - b).join('.')).join('/') +
      '/' + cells.at(-1) % 9;
  }).sort()[0];
}

export function planHash(plan) {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

export function assertPlan(plan, source, core, { replay = false } = {}) {
  // 已完成批次只按完整采集清单的指纹开放只读重放，继续采集必须匹配当前引擎。
  if (replay && planHash(plan) === 'd669837a695c59e652c8298fc4a5458b87b145712c51ac30540bcf95a673ea38') return;
  verifyCurrent(plan, configuration(source, core, plan.backend), replay);
}

// SQLite 行可能乱序到达。完整导出的文件还要求编号连续、分层和复弈组齐全。
export function corpus(core, plan) {
  const { rule, initial, grid, advance, maps } = reference(core, { plan });
  const counts = {}, repeats = new Map();

  function check(row, index) {
    const { moves, seed, start, winner, engines, repeatGroup, repeatIndex, kind } = row;
    assert.equal(row.index, index);
    assert.equal(seed, plan.seed + index);
    assert(Object.hasOwn(plan.goals, kind) && [0, 1, 2].includes(winner));
    assert(Number.isInteger(start) && start >= 0 && start < moves.length);
    assert.equal(kind === 'natural', start === 0);
    assert.equal(engines.length, moves.length - start);
    const rng = core.createRng(seed ^ 0x9e3779b9);
    for (const engine of engines) assert.equal(engine, rng.next() < plan.minimaxChance ? '0' : '1');
    const opening = moves.slice(0, 6);
    assert.equal(row.family, maps.map(m => opening.map(i => m[i]).join('.')).sort()[0]);
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind !== 'repeat') return;
    const key = moves.slice(0, start).join('.');
    const group = repeats.get(repeatGroup) ?? { key, members: new Set() };
    assert.equal(group.key, key);
    assert(Number.isInteger(repeatIndex) && repeatIndex >= 0 && repeatIndex < 20);
    assert(!group.members.has(repeatIndex), '复弈编号重复 ' + index);
    group.members.add(repeatIndex);
    repeats.set(repeatGroup, group);
  }

  function complete() {
    assert.deepEqual(counts, plan.goals);
    assert.equal(repeats.size * 20, plan.goals.repeat);
    for (const group of repeats.values()) assert.equal(group.members.size, 20);
  }

  function replay(row, visit) {
    let state = initial;
    for (let ply = 0; ply < row.moves.length; ply++) {
      visit?.(state, ply);
      state = advance(state, row.moves[ply]);
    }
    const result = rule.outcome(state, grid);
    assert(result && (result.kind === 'win' ? result.winner : 2) === row.winner, '棋谱终局错误 ' + row.index);
    return state;
  }
  return { initial, grid, maps, check, complete, replay };
}
