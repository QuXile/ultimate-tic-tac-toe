import type { Position } from '../engine';
import { cellIndex } from '../grid';
import { commonRules } from '../mechanics/moves';
import { createRng, randomUint32 } from '../rng';
import { gameRule } from '../rules';
import type { Settings, WinRateBudget } from '../types';
import type { Estimates, Probabilities, Proof, RatingMethod } from '../review';
import { drawRateOf, winRateOf } from '../winRate';
import { calibrateMcts, calibrationFor } from './calibration';
import { evaluatePosition, type ModelLoader } from './tasks';
import { searchControl } from './util';
import { now, Reply, reviewSearch, searchMemory } from './wasm';

export type RatingRequest =
  | { rating: 'prepare'; model?: string; settings: Settings }
  | { rating: 'prove'; state: Position; nodes: number; until: number }
  | { rating: 'estimate'; state: Position; method: RatingMethod; settings: Settings; until: number; seed?: number; weakOnly?: boolean };

function groups(s: Position, symmetric = true) {
  const legal = commonRules.legal(s, s.grid);
  return symmetric ? commonRules.symmetryGroups(s, s.grid, legal) : legal.map(m => [m]);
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

function expand<T>(s: Position, data: Int32Array, read: (a: number, b: number, c: number) => T) {
  const values: T[] = [];
  for (let i = 0; i < data[Reply.Count]!; ++i) {
    const j = Reply.Header + 4 * i;
    values[data[j]!] = read(data[j + 1]!, data[j + 2]!, data[j + 3]!);
  }
  if (s.ply < 3) for (const group of groups(s)) {
    const first = group[0]!;
    const value = values[cellIndex(s.grid, first.board, first.cell)]!;
    for (const m of group) values[cellIndex(s.grid, m.board, m.cell)] = value;
  }
  return values;
}

export function prove(s: Position, nodes: number, deadline = 0): Proof {
  const data = reviewSearch(s, nodes, deadline);
  const bounds = expand<[number, number, number?]>(s, data, (a, b, steps) => [(a + 1) / 2, (b + 1) / 2, steps || undefined]);
  return { bounds, nodes: data[Reply.Nodes]! };
}

function average(values: Probabilities[]): Probabilities {
  const component = (i: number) => values.reduce((sum, p) => sum + p[i]!, 0) / values.length;
  return [component(0), component(1), component(2)];
}

export async function estimateMoves(s: Position, settings: Settings, method: RatingMethod, deadline = 0,
    seed = randomUint32(), load?: ModelLoader, weakOnly = false): Promise<Estimates> {
  const { grid, current: p } = s;
  const candidates = groups(s, method.engine !== 'gnn' || method.symmetric).map(group => ({
    ids: group.map(m => cellIndex(grid, m.board, m.cell)), state: commonRules.apply(s, grid, group[0]!),
  }));
  const net = method.engine === 'gnn' ? await load?.(method.model, gameRule, settings) : undefined;
  const calibration = method.engine === 'mcts' && calibrationFor({ settings }, method.strategy);
  const rng = createRng(seed);
  const result: Estimates = { values: [], units: 0, weakUnits: 0 };
  const score = (r: Probabilities) => r[2 * p]! + r[1] / 2;

  const pass = async (n: number) => {
    const rates: Probabilities[] = [], corrected: Probabilities[] = [], costs: number[] = [];
    for (const { state, ids } of candidates) {
      searchControl.check();
      const left = deadline ? deadline - now() : 0;
      if (deadline && left <= 0) return;
      const budget: WinRateBudget = method.engine === 'mcts'
        ? { strategy: method.strategy, playouts: n, timeLimitMs: left }
        : { neural: { model: method.model, mode: n ? 'puct' : 'value', visits: n, exploration: method.exploration },
            playouts: 0, timeLimitMs: left };
      const r = await evaluatePosition(gameRule, { settings, state, budget, rngSeed: rng.int(2 ** 32) },
        net ? async () => net : undefined);
      if ('truncated' in r ? r.truncated : r.engine === 'puct' && r.visits < n && !r.proven) return;
      const raw: Probabilities = [winRateOf(r, 0), drawRateOf(r), winRateOf(r, 1)];
      const adjusted = calibrateMcts(r, state.ply, calibration);
      for (const id of ids) {
        rates[id] = raw;
        if (adjusted) corrected[id] = adjusted;
        if (r.engine === 'mcts' && !r.decided && r.elapsedMs >= 4) costs[id] = r.elapsedMs / r.playouts;
        if ('proven' in r && r.proven || r.decided) (result.proven ??= [])[id] = score(raw);
      }
    }
    return { rates, corrected, costs };
  };

  const direct = method.engine === 'gnn' && !method.visits;
  let weak = method.engine === 'mcts' ? method.weakIterations : 0;
  let budget = method.engine === 'mcts' ? method.iterations : method.visits;
  // 限时下先用完整的一轮估计吞吐量。预留大部分时间给两轮复查，测量本身也计入上限。
  if (deadline && weak && !weakOnly) {
    const t = now(), sample = 16;
    const trial = await pass(sample);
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
  for (let k = 0; k < (weak ? 4 : 1); k++) {
    const trial = await pass(weak ? Math.floor((weak + k) / 4) : 0);
    if (!trial) return result;
    rounds.push(trial.rates);
  }
  result.weakUnits = weak;
  result.values = rounds[0]!.map((rates, i) => {
    if (!weak) return { rates, weak: direct ? undefined : score(rates), estimate: weakOnly ? undefined : score(rates) };
    const samples = rounds.map(round => round[i]!);
    const mean = average(samples);
    return { rates: mean, weak: score(mean), impressions: samples.map(score) };
  });
  if (weakOnly || direct) return result;

  const left = budget - (weak || 1);
  // 先按初看实际耗时分配两轮。两次模拟用独立随机流，网络比较两种搜索量。
  const available = deadline ? Math.floor((deadline - now()) * (weak || 1) / Math.max(.1, now() - start) * .75) : left;
  if (weak && available < 128) return result;
  const units = Math.min(left, Math.max(3, available));
  const n = Math.floor(units / (net ? 3 : 2)), m = net ? units - n : n;
  const first = await pass(n);
  const second = first && await pass(m);
  if (first && second) {
    result.units = n + m;
    const summarize = (a: Probabilities, b: Probabilities) => {
      const rates = net ? b : average([a, b]);
      return { rates, first: score(a), second: score(b), estimate: score(rates) };
    };
    result.values = result.values.map((preview, i) => {
      const a = first.corrected[i], b = second.corrected[i];
      return { ...preview, msPerPlayout: second.costs[i] ?? first.costs[i], ...summarize(first.rates[i]!, second.rates[i]!), correction: a && b && summarize(a, b) };
    });
  }
  return result;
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
  const deadline = request.until ? Math.max(.001, request.until - performance.timeOrigin) : 0;
  if (request.rating === 'prove') return prove(request.state, request.nodes, deadline);
  return estimateMoves(request.state, request.settings, request.method, deadline, request.seed, load, request.weakOnly);
}
