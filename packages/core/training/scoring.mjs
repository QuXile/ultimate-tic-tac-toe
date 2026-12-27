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

export const cross = {
  strategy: 'cross', minimaxChance: .9,
  goals: { natural: 10000, focus: 10000, opening: 30000, middle: 20000, repeat: 10000, tactical: 20000 },
  budget: { depth: 13, iterations: 65536, after: 40, late: { depth: 16, iterations: 131072 } },
  configuration: (source, core, backend) => configuration(source, core, backend, true),
  assertPlan(plan, source, core, { replay = false } = {}) {
    verifyCurrent(plan, cross.configuration(source, core, plan.backend), replay);
  },
  corpus,
};

function settingsOf(core, spanning) {
  const preset = spanning ? 'scoring-cross-balanced' : 'scoring-default';
  const settings = { ...core.presetSettings(preset), ...core.ANY_OPENING };
  return {
    version: 1, rule: spanning ? preset : 'scoring-uttt', settings, graph: 1,
    focus: spanning ? [4, 22, 58, 76] : [37, 39, 41, 43],
    engines: ['minimax', 'mcts'], temperature: 0, exploration: .56,
  };
}

export function configuration(source, core, backend = 'native', spanning = false) {
  assert(backend === 'wasm' || backend === 'native');
  const hash = createHash('sha256').update(source);
  for (const file of ['scoring.mjs', 'corpus.mjs', 'reference.mjs', 'games.mjs', ...(backend === 'native' ? nativeFiles : [])]) {
    hash.update(readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  }
  const base = { ...settingsOf(core, spanning), backend, engine: hash.digest('hex') };
  return spanning ? { ...base, seed: 822000000, strategy: cross.strategy,
    goals: cross.goals, budget: cross.budget, minimaxChance: cross.minimaxChance }
    : { ...base, seed: 310600000, goals, budget, minimaxChance: .75 };
}

export function assertPlan(plan, source, core, { firstBatch = false, replay = false } = {}) {
  const fingerprint = firstBatch ? '089a671a04c6751fd625d01021adb6874d1fb438b37cf99db63c627d486103ea'
    : '0404733d0a20aed9ef978079322f82095acc22242c4599c72b60a97c6e9a42be';
  if (replay && planHash(plan) === fingerprint) return;
  assert(!firstBatch, '积分试采清单不匹配');
  verifyCurrent(plan, configuration(source, core, plan.backend), replay);
}

function schedule(goals, spanning) {
  const rounds = Object.values(goals).reduce((n, v) => n + v) / 20;
  const cycle = Object.entries(goals).flatMap(([kind, goal]) => {
    const count = goal / rounds;
    return Array.from({ length: count }, (_, n) => ({ kind, count, n, at: (n + .5) / count }));
  }).sort((a, b) => a.at - b.at);
  return index => {
    const { kind, count, n } = cycle[index % cycle.length];
    const rank = Math.floor(index / cycle.length) * count + n;
    if (kind === 'tactical') {
      const tactics = spanning ? ['boundary', 'multi', 'deny', 'settle'] : ['score', 'disagreement'];
      return { kind, rank, tactic: tactics[rank % tactics.length] };
    }
    if (kind !== 'repeat') return { kind, rank };
    return { kind, rank, repeatGroup: Math.floor(rank / 100) * 5 + rank % 5, repeatIndex: Math.floor(rank / 5) % 20 };
  };
}

export function sampling(core, plan, { initial, grid }) {
  const rule = core.gameRule;
  const id = move => move.board * 9 + move.cell;
  const groups = rule.symmetryGroups(initial, grid, rule.legal(initial, grid));
  const spanning = plan.strategy === 'cross';
  if (spanning) {
    assert.equal(plan.rule, 'scoring-cross-balanced');
    assert.equal(core.searchProfile(initial).strategy, 'cross');
  }
  const stratum = schedule(plan.goals, spanning);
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

  // 前缀只筛选起点。结算层保留主动结束与继续对弈两种走法，其余层排除一手结算。
  function suitable(state, options, { kind, tactic, rank }) {
    if (kind === 'middle') return options.length >= 2;
    if (tactic === 'settle') {
      if (options.length < 2) return false;
      const closed = options.filter(m => apply(state, m).settled).length;
      return closed > 0 && closed < options.length;
    }
    if (options.length < 3 || Math.abs(state.scores[0] - state.scores[1]) > (spanning ? 3 : 1)) return false;
    const children = options.map(m => apply(state, m));
    if (children.some(child => rule.outcome(child, grid))) return false;
    if (kind === 'repeat') return true;
    const p = state.current;
    if (tactic === 'boundary') return children.some(s => s.spanning[p] > state.spanning[p]) &&
      children.some(s => s.spanning[p] === state.spanning[p]);
    if (tactic === 'multi') return children.some(s => s.spanning[p] > state.spanning[p] && s.scores[p] - state.scores[p] >= 2);
    if (tactic === 'deny') {
      const next = children.map(s => rule.legal(s, grid).some(m => apply(s, m).spanning[1 - p] > s.spanning[1 - p]));
      return next.includes(false) && next.includes(true);
    }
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

  function recipe(index, { kind, rank, repeatGroup, tactic }) {
    const round = Math.floor(rank / groups.length);
    const seed = spanning ? plan.seed ^ 0x643b1e07 : 310800000;
    const rng = core.createRng(seed + (repeatGroup === undefined ? index : total + repeatGroup));
    const length = kind === 'focus' ? (rank % 8 < 4 ? 1 : 5 + rng.int(8))
      : kind === 'opening' ? (round % 5 ? 5 + rng.int(8) : 1)
      : kind === 'middle' ? 14 + rng.int(35)
      : tactic === 'settle' ? 48 + rng.int(12)
      : kind === 'repeat' ? 16 + rng.int(29) : 22 + rng.int(29);
    return { length, end: tactic === 'settle' ? 80 : length + 10, rng };
  }

  function prefix(index, meta) {
    if (meta.kind === 'natural') return [];
    const start = first(meta);
    const { length, end, rng } = recipe(index, meta);
    const ai = mini.create({ budget: 'work', depth: 3, temperature: 4, strategy: plan.strategy }, undefined, rng);
    for (;;) {
      const moves = [start];
      let state = apply(initial, { board: Math.floor(start / 9), cell: start % 9 });
      while (moves.length <= end && !rule.outcome(state, grid)) {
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

// 保留同一起点的全部复弈和胜负票，只在统计时合并对称棋谱。
function pathKey(maps, moves) {
  return maps.map(map => Buffer.from(moves.map(m => map[m])).toString('base64')).sort()[0];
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
      const { length, end } = recipe(index, meta);
      assert(length <= 12 ? row.start === length : row.start >= length && row.start <= end, '前缀长度错误 ' + index);
    }
    assert.equal(row.openingState, openingKey(shared.maps, row.moves));
    if (plan.strategy === 'cross') assert.equal(row.trajectory, pathKey(shared.maps, row.moves));
    if (meta.tactic === 'disagreement') history?.update(JSON.stringify([index, meta.rank, row.moves.slice(0, row.start)]));
  }, complete() {
    shared.complete();
    if (history) assert.equal(history.digest('hex'), recordedStarts, '归档的战术分歧起点已变化');
  }, replay(row, visit) {
    const check = plan.goals.tactical && row.start > 12 && !(history && row.tactic === 'disagreement');
    const result = shared.replay(row, check ? (state, ply) => {
      if (ply === row.start) assert(suitable(state, core.gameRule.legal(state, shared.grid), row), '起点不符 ' + row.index);
      visit?.(state, ply);
    } : visit);
    if (plan.strategy === 'cross') {
      assert.deepEqual(result.local, row.local);
      assert.deepEqual(result.spanning, row.spanning);
      assert.deepEqual(result.scores, row.local.map((n, p) => n + row.spanning[p]));
    }
  } };
}

export function summary(db, rule) {
  const s = db.prepare(`SELECT count(*) n, sum(data->>'winner' = 0) x, sum(data->>'winner' = 1) o,
    count(DISTINCT data->>'openingState') starts, count(DISTINCT data->>'$.moves[0]') cells FROM games`).get();
  const spanning = rule === 'cross-lines';
  console.log(spanning ? '跨宫连线，先胜 / 和 / 后胜' : '宫内连线，先胜 / 和 / 后胜', s.x, '/', s.n - s.x - s.o, '/', s.o,
    '· 首手覆盖', s.cells + '/81 · 六手对称局面', s.starts);
  if (spanning) {
    const { paths, uniqueD4 } = db.prepare(`SELECT count(DISTINCT data->>'moves') paths,
      count(DISTINCT data->>'trajectory') uniqueD4 FROM games`).get();
    console.log('完整棋谱去重', paths, '· 合并旋转镜像后', uniqueD4);
  }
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
    if (plan.strategy === 'cross') result.trajectory = pathKey(maps, result.moves);
    parentPort.postMessage({ index, ...meta, ...result, openingState: openingKey(maps, result.moves) });
  });
}
