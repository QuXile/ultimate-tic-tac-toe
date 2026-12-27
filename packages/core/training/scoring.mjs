import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { corpus as sharedCorpus, openingKey, planHash, verifyCurrent } from './corpus.mjs';
import { nativeSearch, nativeFiles } from './native.mjs';
import { reference } from './reference.mjs';

export const recordedEngine = 'f1ee2896e8d9e39d5c523eef22ff6f20821f50660abea59d5ec38eb01e3650c1';

// 旧引擎逐一复核过的 5,000 个分歧起点。按编号校验完整前缀，避免新算法的同分选择改变历史分层。
const recordedStarts = 'eb054d0ce99f5f2743b899fc9d19d09e7abefcc029926af5342f29c2ecc60346';

export const goals = { natural: 5000, focus: 20000, opening: 25000, middle: 20000, repeat: 20000, tactical: 10000 };
export const budget = { depth: 17, iterations: 786432, after: 40, late: { depth: 19, iterations: 1048576 } };

function settingsOf(core) {
  const settings = { ...core.presetSettings('scoring-default'), ...core.ANY_OPENING };
  return {
    version: 1, rule: 'scoring-uttt', settings, graph: 1, focus: [37, 39, 41, 43],
    engines: ['minimax', 'mcts'], temperature: 0, exploration: .56,
  };
}

export function configuration(source, core, backend = 'native') {
  assert(backend === 'wasm' || backend === 'native');
  const hash = createHash('sha256').update(source);
  for (const file of ['scoring.mjs', 'corpus.mjs', 'reference.mjs', ...(backend === 'native' ? nativeFiles : [])]) {
    hash.update(readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  }
  return { ...settingsOf(core), backend, engine: hash.digest('hex'), seed: 310600000, goals, budget, minimaxChance: .75 };
}

export function assertPlan(plan, source, core, { firstBatch = false, replay = false } = {}) {
  const fingerprint = firstBatch ? '089a671a04c6751fd625d01021adb6874d1fb438b37cf99db63c627d486103ea'
    : '0404733d0a20aed9ef978079322f82095acc22242c4599c72b60a97c6e9a42be';
  if (replay && planHash(plan) === fingerprint) return;
  assert(!firstBatch, '积分试采清单不匹配');
  verifyCurrent(plan, configuration(source, core, plan.backend), replay);
}

function schedule(goals) {
  const rounds = Object.values(goals).reduce((n, v) => n + v) / 20;
  const cycle = Object.entries(goals).flatMap(([kind, goal]) => {
    const count = goal / rounds;
    return Array.from({ length: count }, (_, n) => ({ kind, count, n, at: (n + .5) / count }));
  }).sort((a, b) => a.at - b.at);
  return index => {
    const { kind, count, n } = cycle[index % cycle.length];
    const rank = Math.floor(index / cycle.length) * count + n;
    if (kind === 'tactical') return { kind, rank, tactic: rank % 2 ? 'disagreement' : 'score' };
    if (kind !== 'repeat') return { kind, rank };
    return { kind, rank, repeatGroup: Math.floor(rank / 100) * 5 + rank % 5, repeatIndex: Math.floor(rank / 5) % 20 };
  };
}

export function sampling(core, plan, { initial, grid }) {
  const rule = core.gameRule;
  const id = move => move.board * 9 + move.cell;
  const groups = rule.symmetryGroups(initial, grid, rule.legal(initial, grid));
  const stratum = schedule(plan.goals);
  const total = Object.values(plan.goals).reduce((a, b) => a + b);
  const mini = rule.ais.find(ai => ai.id === 'minimax');
  const mcts = rule.ais.find(ai => ai.id === 'mcts');
  const apply = (state, move) => rule.apply(state, grid, move);
  assert.equal(groups.length, 15);
  function first({ kind, rank, repeatGroup }) {
    if (kind === 'focus') return plan.focus[rank % plan.focus.length];
    const ordinal = repeatGroup ?? rank;
    const orbit = groups[ordinal % groups.length];
    return id(orbit[Math.floor(ordinal / groups.length) % orbit.length]);
  }

  // 只用浅搜筛起点。复弈、分歧和计分选择都要求局面接近，且不能一手结算。
  function suitable(state, options, { kind, tactic, rank }) {
    if (kind === 'middle') return options.length >= 2;
    if (options.length < 3 || Math.abs(state.scores[0] - state.scores[1]) > 1) return false;
    const children = options.map(m => apply(state, m));
    if (children.some(child => rule.outcome(child, grid))) return false;
    if (kind === 'repeat') return true;
    const p = state.current;
    if (tactic === 'score') {
      const gains = children.map(child => child.scores[p] - state.scores[p]);
      return Math.min(...gains) < Math.max(...gains);
    }
    const probe = { budget: 'work', depth: 4, iterations: 2048, temperature: 0, exploration: plan.exploration };
    const pick = ai => {
      const rng = core.createRng(311000000 + rank);
      return id(ai.create(probe, undefined, rng).selectMove(state, p));
    };
    return pick(mini) !== pick(mcts);
  }

  function recipe(index, { kind, rank, repeatGroup }) {
    const round = Math.floor(rank / groups.length);
    const rng = core.createRng(310800000 + (repeatGroup === undefined ? index : total + repeatGroup));
    const length = kind === 'focus' ? (rank % 8 < 4 ? 1 : 5 + rng.int(8))
      : kind === 'opening' ? (round % 5 ? 5 + rng.int(8) : 1)
      : kind === 'middle' ? 14 + rng.int(35)
      : kind === 'repeat' ? 16 + rng.int(29) : 22 + rng.int(29);
    return { length, rng };
  }

  function prefix(index, meta) {
    if (meta.kind === 'natural') return [];
    const start = first(meta);
    const { length, rng } = recipe(index, meta);
    const ai = mini.create({ budget: 'work', depth: 3, temperature: 4 }, undefined, rng);
    for (;;) {
      const moves = [start];
      let state = apply(initial, { board: Math.floor(start / 9), cell: start % 9 });
      while (moves.length <= length + 10 && !rule.outcome(state, grid)) {
        const options = rule.legal(state, grid);
        if (moves.length >= length && (length <= 12 || suitable(state, options, meta))) return moves;
        const explore = moves.length < 12 && !rng.int(5);
        const move = explore ? options[rng.int(options.length)] : ai.selectMove(state, state.current);
        moves.push(id(move));
        state = apply(state, move);
      }
    }
  }
  return { stratum, first, prefix, recipe, suitable };
}

// 同一六手盘面可能由不同顺序抵达。分区时连同指向宫一起按八种朝向归组。
export function corpus(core, plan) {
  const shared = sharedCorpus(core, plan);
  const history = plan.engine === recordedEngine ? createHash('sha256') : null;
  const { stratum, first, recipe, suitable } = sampling(core, plan, shared);
  return { ...shared, check(row, index) {
    shared.check(row, index);
    const meta = stratum(index);
    for (const field of Object.keys(meta)) assert.equal(row[field], meta[field]);
    if (meta.kind !== 'natural') assert.equal(row.moves[0], first(meta));
    if (plan.goals.tactical && meta.kind !== 'natural') {
      const { length } = recipe(index, meta);
      assert(length <= 12 ? row.start === length : row.start >= length && row.start <= length + 10, '前缀长度错误 ' + index);
    }
    assert.equal(row.openingState, openingKey(shared.maps, row.moves));
    if (meta.tactic === 'disagreement') history?.update(JSON.stringify([index, meta.rank, row.moves.slice(0, row.start)]));
  }, complete() {
    shared.complete();
    if (history) assert.equal(history.digest('hex'), recordedStarts, '归档的战术分歧起点已变化');
  }, replay(row, visit) {
    if (!plan.goals.tactical || row.start <= 12 || (history && row.tactic === 'disagreement')) return shared.replay(row, visit);
    shared.replay(row, (state, ply) => {
      if (ply === row.start) assert(suitable(state, core.gameRule.legal(state, shared.grid), row), '起点不符 ' + row.index);
      visit?.(state, ply);
    });
  } };
}

export function summary(db) {
  const s = db.prepare(`SELECT count(*) n, sum(data->>'winner' = 0) x, sum(data->>'winner' = 1) o,
    count(DISTINCT data->>'openingState') starts, count(DISTINCT data->>'$.moves[0]') cells FROM games`).get();
  console.log('积分 · 宫内连线，先胜 / 和 / 后胜', s.x, '/', s.n - s.x - s.o, '/', s.o,
    '· 首手覆盖', s.cells + '/81 · 六手对称局面', s.starts);
}

if (!isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const { source, plan, accelerator } = workerData;
  const core = await import(source);
  const game = reference(core, { plan, search: accelerator && nativeSearch(core, accelerator) });
  const { stratum, prefix } = sampling(core, plan, game);
  const { maps } = game;
  const policy = { ...plan.budget, minimaxChance: plan.minimaxChance };
  parentPort.on('message', async index => {
    const meta = stratum(index);
    const result = await game.play(prefix(index, meta), plan.seed + index, policy);
    parentPort.postMessage({ index, ...meta, ...result, openingState: openingKey(maps, result.moves) });
  });
}
