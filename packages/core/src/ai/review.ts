import { afterMove } from '../distance';
import type { Position } from '../engine';
import { cellIndex } from '../grid';
import { commonRules } from '../mechanics/moves';
import { createRng, randomUint32 } from '../rng';
import { gameRule } from '../rules';
import type { Settings } from '../types';
import type { Estimates, Probabilities, Proof, ProofGoal, ProofSeed, RatingMethod } from '../review';
import { drawRateOf, estimateWinRateMcts, winRateOf } from '../winRate';
import { calibrateMcts, calibrationFor } from './calibration';
import type { ModelLoader } from './tasks';
import { graphEncoder, type Predictor } from './neural/graph';
import { infer, neuralSearch } from './neural/search';
import { searchControl } from './util';
import { now, Reply, readDistance, reviewSearch, searchMemory } from './wasm';

export type SolverReply = Proof & { trail?: Uint8Array };

interface EstimateOptions {
  weakOnly?: boolean;
  distances?: boolean;
  recheck?: number;
}

export type RatingRequest =
  | { rating: 'prepare'; model?: string; settings: Settings }
  | { rating: 'extend'; state: Position; candidate: ProofSeed; goal: ProofGoal; ms: number }
  | { rating: 'prove'; state: Position; nodes: number; goal?: ProofGoal; until: number }
  | ({ rating: 'estimate'; state: Position; method: RatingMethod; settings: Settings; until: number; seed?: number } & EstimateOptions);

function groups(s: Position, source = s) {
  const legal = commonRules.legal(s, s.grid);
  return commonRules.symmetryGroups(source, s.grid, legal);
}

export function ratingIds(s: Position) {
  return commonRules.legal(s, s.grid).map(m => cellIndex(s.grid, m.board, m.cell));
}

export function immediateProof(s: Position): Proof {
  const bounds: Proof['bounds'] = [];
  for (const move of commonRules.legal(s, s.grid)) {
    const end = commonRules.apply(s, s.grid, move).settled;
    if (!end || end.kind === 'aborted') continue;
    const value = end.kind === 'draw' ? .5 : Number(end.winner === s.current);
    bounds[cellIndex(s.grid, move.board, move.cell)] = [value, value, 1];
  }
  return { bounds, nodes: 0 };
}

export function prove(s: Position, nodes: number, deadline = 0, goal: ProofGoal = 'steps', seed?: ProofSeed, reuse = false): SolverReply {
  const started = now();
  const { engine, data, trail } = reviewSearch(s, nodes, deadline, goal, seed, reuse);
  const bounds: Proof['bounds'] = [];
  for (let i = 0; i < data[Reply.Count]!; ++i) {
    const j = Reply.Header + 4 * i;
    const steps = goal !== 'outcome' && data[j + 1] === data[j + 2] ? readDistance(engine, i) : undefined;
    bounds[data[j]!] = [(data[j + 1]! + 1) / 2, (data[j + 2]! + 1) / 2, steps];
  }
  if (s.ply < 3) for (const group of groups(s)) {
    const first = group[0]!;
    const value = bounds[cellIndex(s.grid, first.board, first.cell)];
    if (!value) continue;
    for (const m of group) bounds[cellIndex(s.grid, m.board, m.cell)] = value;
  }
  return { bounds, trail, elapsedMs: now() - started, nodes: data[Reply.Nodes]!, timedOut: !!data[Reply.TimedOut], features: data[Reply.Kernel]!, searched: data[Reply.Count]! };
}

function average(values: Probabilities[]): Probabilities {
  const component = (i: number) => values.reduce((sum, p) => sum + p[i]!, 0) / values.length;
  return [component(0), component(1), component(2)];
}

export async function estimateMoves(s: Position, settings: Settings, method: RatingMethod, deadline = 0,
    seed = randomUint32(), load?: ModelLoader, options: EstimateOptions = {}): Promise<Estimates> {
  const job = prepare(s, method.engine === 'mcts' || method.symmetric, seed, deadline, options);
  if (method.engine === 'gnn') {
    if (!load) throw Error('当前环境无法加载模型。');
    return neuralMoves(job, method, await load(method.model, gameRule, settings));
  }
  return simulateMoves(job, method, settings);
}

function prepare(s: Position, symmetric: boolean, seed: number, deadline: number, options: EstimateOptions) {
  const { grid, current: p } = s;
  // 先按限制列出合法首步。比较落子后的等价性时首步限制已失效。
  const source = s.ply ? s : { ...s, nextBoard: null, opening: null };
  const orbits = groups(s, source);
  const moves = symmetric ? orbits : orbits.flat().map(m => [m]);
  const candidates = moves.map(group => ({
    ids: group.map(m => cellIndex(grid, m.board, m.cell)), state: commonRules.apply(s, grid, group[0]!),
  }));
  const rng = createRng(seed);
  const result: Estimates = { values: [], units: 0, weakUnits: 0 };
  if (orbits.length === 1 && orbits[0]!.length > 1) result.equivalent = true;
  const score = (r: Probabilities) => r[2 * p]! + r[1] / 2;

  return { s, grid, candidates, rng, result, score, deadline, options };
}

async function neuralMoves(job: ReturnType<typeof prepare>, method: RatingMethod & { engine: 'gnn' }, net: Predictor) {
  const { s, grid, candidates, rng, result, score, deadline, options: { weakOnly, distances, recheck } } = job;
  const encode = graphEncoder(s);
  const started = now();
  const search = method.visits > 0 && !weakOnly;
  const roots = [];
  let buffer: Float32Array | undefined;
  const initial: Estimates['values'] = [];
  for (const { state, ids } of candidates) {
    if (deadline && now() >= deadline) return result;
    let rates: Probabilities;
    const end = state.settled;
    if (end) {
      rates = end.kind !== 'win' ? [0, 1, 0] : end.winner ? [0, 0, 1] : [1, 0, 0];
      for (const id of ids) (result.proven ??= [])[id] = [score(rates), 1];
    } else {
      const graph = encode(state, gameRule.legal(state, grid), buffer);
      buffer = graph.nodes;
      const prediction = await infer(net, graph, search ? 'legal' : 'value');
      const [win, draw, loss] = prediction.probabilities;
      rates = state.current ? [loss, draw, win] : prediction.probabilities;
      if (search) roots.push({ state, ids, prediction });
    }
    const value = score(rates);
    for (const id of ids) initial[id] = {
      rates, weak: method.visits ? value : undefined, estimate: search && !end ? undefined : value,
      first: end ? value : undefined, second: end ? value : undefined,
    };
  }
  result.values = initial;
  if (!roots.length) return result;

  // 同一棵树在半程读数，完整保留初看。各候选只发布共同完成的最深一轮。
  const available = deadline ? 1 + Math.floor((deadline - now()) * .8 / Math.max(.1, now() - started)) : method.visits;
  const limit = recheck ?? Math.min(method.visits, available);
  if (limit < 4) return result;
  const probe = Math.floor(limit / 2);
  const complete = initial.slice(), partial = initial.slice();
  let finished = true;
  for (const { state, ids, prediction } of roots) {
    const left = deadline ? deadline - now() : 0;
    if (deadline && left <= 0) return result;
    const r = await neuralSearch(gameRule, state, net, {
      mode: 'evaluate', limit, probe, distances, initialPrediction: prediction,
      timeLimitMs: left, exploration: method.exploration, temperature: 0, rng,
    }, encode);
    if (!r.probe) return result;
    if (!r.proven && r.visits < limit) finished = false;
    const first = score(r.probe), second = score(r.probabilities);
    for (const id of ids) {
      if (r.proven) (result.proven ??= [])[id] = [second, afterMove(r.steps)];
      partial[id] = { ...initial[id], rates: r.probe, estimate: first, first };
      complete[id] = { ...initial[id], rates: r.probabilities, estimate: second, first, second };
    }
  }
  result.units = finished ? limit : probe;
  result.values = finished ? complete : partial;
  return result;
}

function simulateMoves(job: ReturnType<typeof prepare>, method: RatingMethod & { engine: 'mcts' }, settings: Settings) {
  const { grid, candidates, rng, result, score, deadline, options: { weakOnly, recheck } } = job;
  const calibration = calibrationFor({ settings }, method.strategy);
  const pass = (n: number) => {
    const rates: Probabilities[] = [], corrected: Probabilities[] = [], costs: number[] = [];
    for (const { state, ids } of candidates) {
      searchControl.check();
      const left = deadline ? deadline - now() : 0;
      if (deadline && left <= 0) return;
      const r = estimateWinRateMcts(gameRule, grid, state, {
        budget: { strategy: method.strategy, playouts: n, timeLimitMs: left }, rng: createRng(rng.int(2 ** 32)),
      });
      if (r.truncated) return;
      const raw: Probabilities = [winRateOf(r, 0), drawRateOf(r), winRateOf(r, 1)];
      const adjusted = calibrateMcts(r, state.ply, calibration);
      for (const id of ids) {
        rates[id] = raw;
        if (adjusted) corrected[id] = adjusted;
        if (!r.decided && r.elapsedMs >= 4) costs[id] = r.elapsedMs / r.playouts;
        if (r.decided) (result.proven ??= [])[id] = [score(raw), 1];
      }
    }
    return { rates, corrected, costs };
  };

  if (recheck) return verify(recheck / 2);
  let weak = method.weakIterations;
  let budget = method.iterations;
  // 限时下先用完整的一轮估计吞吐量。预留大部分时间给两轮复查，测量本身也计入上限。
  if (deadline && !weakOnly) {
    const t = now(), sample = 16;
    const trial = pass(sample);
    if (!trial) return result;
    result.weakUnits = sample;
    result.values = trial.rates.map(rates => ({ rates, weak: score(rates), impressions: [score(rates)] }));
    const remaining = (deadline - now()) * sample / Math.max(.1, now() - t);
    if (remaining < sample) return result;
    weak = Math.min(weak, Math.max(sample, Math.floor(remaining / 4)));
    budget -= sample;
  }
  const start = now();
  const rounds: Probabilities[][] = [];
  for (let k = 0; k < 4; k++) {
    const trial = pass(Math.floor((weak + k) / 4));
    if (!trial) return result;
    rounds.push(trial.rates);
  }
  result.weakUnits = weak;
  result.values = rounds[0]!.map((_, i) => {
    const samples = rounds.map(round => round[i]!);
    const mean = average(samples);
    return { rates: mean, weak: score(mean), impressions: samples.map(score) };
  });
  if (weakOnly) return result;

  const left = budget - weak;
  // 两次复查使用独立随机流。
  const available = deadline ? Math.floor((deadline - now()) * weak / Math.max(.1, now() - start) * .75) : left;
  if (available < 128) return result;
  return verify(Math.floor(Math.min(left, available) / 2));

  function verify(n: number) {
    const first = pass(n);
    if (!first) return result;
    const second = pass(n);
    result.units = second ? n * 2 : n;
    const summarize = (a: Probabilities, b?: Probabilities) => {
      if (!b) return { rates: a, first: score(a), estimate: score(a) };
      const rates = average([a, b]);
      return { rates, first: score(a), second: score(b), estimate: score(rates) };
    };
    result.values = first.rates.map((rates, i) => {
      const a = first.corrected[i], b = second?.corrected[i];
      return {
        ...result.values[i], msPerPlayout: second?.costs[i] ?? first.costs[i],
        ...summarize(rates, second?.rates[i]), correction: a && (!second || b) ? summarize(a, b) : undefined,
      };
    });
    return result;
  }
}

export async function ratingTask(request: RatingRequest, load?: ModelLoader) {
  if (request.rating === 'prepare') {
    searchMemory();
    if (request.model) {
      if (!load) throw Error('当前环境无法加载模型。');
      await load(request.model, gameRule, request.settings);
    }
    return true;
  }
  if (request.rating === 'extend') {
    searchMemory();
    return prove(request.state, 256_000_000, now() + request.ms, request.goal, request.candidate);
  }
  const deadline = request.until ? Math.max(.001, request.until - performance.timeOrigin) : 0;
  if (request.rating === 'prove') return prove(request.state, request.nodes, deadline, request.goal, undefined, true);
  return estimateMoves(request.state, request.settings, request.method, deadline, request.seed, load, request);
}
