import { errorHint } from '../uiText';
import {
  addTally, ANY_OPENING, cellIndex, emptyTally, fairnessRates, randomUint32,
  type AnyRule, type EstimateHandle, type EstimateHost, type FairnessTally, type ModelPrediction,
  type Move, type Settings, type WinRateBudget, type WinRateEstimate,
} from '@uttt/core';
import { isSymmetricModel } from '../../../models/catalog';
import { createEstimateHost } from '../host';

interface Checkpoint {
  batches: number;
  rates: ReturnType<typeof fairnessRates>;
}

export interface Sample {
  tally: FairnessTally;
  prediction?: ModelPrediction;
  checks: readonly Checkpoint[];
  tolerance: number;
}

export interface AnalysisSnapshot {
  state: 'idle' | 'running' | 'paused' | 'complete' | 'failed';
  waiting?: string;
  points: readonly Sample[];
  symmetry: readonly (readonly number[])[];
  groups: readonly (readonly number[])[];
  covered: number;
  settled: number;
  elapsedMs: number;
  error: string | null;
}

function record(sample: Sample, result: WinRateEstimate): Sample {
  if ('probabilities' in result) return { ...sample, prediction: result };
  const tally = addTally(sample.tally, result);
  if (result.decided) return { ...sample, tally, tolerance: 0 };
  const batches = tally.batches?.count ?? 1;
  if (batches < 8 || tally.playouts < 100) return { ...sample, tally };

  // 批次增加至少四分之一才记一次完整检查。中间读数也要达标，但不占用检查次数。
  const last = sample.checks.at(-1);
  const due = !last || batches >= last.batches * 1.25;
  const readings = [...(due ? sample.checks.slice(-2) : sample.checks), { batches, rates: fairnessRates(tally) }];
  const checks = due ? readings : sample.checks;
  let tolerance = Infinity;
  if (checks.length === 3) {
    tolerance = Math.max(...readings.map(c => c.rates.halfWidth!));
    for (const key of ['p0', 'draw', 'p1'] as const) {
      const values = readings.map(c => c.rates[key]);
      tolerance = Math.max(tolerance, Math.max(...values) - Math.min(...values));
    }
  }
  return { ...sample, tally, checks, tolerance };
}

interface Group {
  move?: Move;
  cells: number[];
  sample: Sample;
}

function ruleKey(rule: AnyRule, settings: Settings, parameters: unknown) {
  const values = rule.settings().map(d => d.visibleWhen?.(settings) === false ? d.default : settings[d.key] ?? d.default);
  return JSON.stringify([rule.meta.id, rule.meta.version, values, parameters]);
}

// 首步落下后，原来的可选范围已失效。只共享直接预测，逐手对弈仍从各自的真实起点出发。
interface Forecast {
  cells: Map<number, ModelPrediction>;
  pending?: EstimateHandle;
}

const forecasts = new Map<string, Forecast>();

function forecastFor(rule: AnyRule, settings: Settings, model: string) {
  const key = ruleKey(rule, { ...settings, ...ANY_OPENING }, model);
  const forecast: Forecast = forecasts.get(key) ?? { cells: new Map() };
  forecasts.delete(key);
  forecasts.set(key, forecast);
  if (forecasts.size > 4) forecasts.delete(forecasts.keys().next().value!);
  return forecast;
}

function progress(rule: AnyRule, settings: Settings, budget: WinRateBudget, map: boolean) {
  const state = rule.create(settings), grid = rule.grid(settings);
  const moves = map || budget.neural ? rule.legal(state, grid) : [];
  const groups: Group[] = [];
  const symmetry: number[][] = [];
  function group(cells: number[], move?: Move) {
    groups.push({ move, cells, sample: { tally: emptyTally(), checks: [], tolerance: Infinity } });
  }
  if (map) {
    const sets = rule.symmetryGroups?.(state, grid, moves) ?? moves.map(move => [move]);
    const share = !budget.neural && !budget.movePlayouts;
    for (const set of sets) {
      const cells = set.map(m => cellIndex(grid, m.board, m.cell));
      for (const i of cells) symmetry[i] = cells;
      if (share) group(cells, set[0]);
    }
    // 外部模型可能依赖朝向，换边验证也要逐格独立采样。
    if (!share) for (const move of moves) group([cellIndex(grid, move.board, move.cell)], move);
  } else group([0]);
  return { groups, groupCells: groups.map(group => group.cells), symmetry, state, grid, moves, budget, cursor: 0, elapsed: 0 };
}

type Progress = ReturnType<typeof progress>;

function cacheForecast(rule: AnyRule, run: Progress, forecast: Forecast, result: WinRateEstimate) {
  if (!('openings' in result) || !result.openings) throw Error('模型未返回首步预测');
  const { model, openings } = result;
  const index = (m: Move) => cellIndex(run.grid, m.board, m.cell);
  for (const { move, probabilities } of openings.choices) {
    forecast.cells.set(index(move), { engine: 'value', model, probabilities, visits: 1,
      proven: false, elapsedMs: 0, playouts: 0, decided: false });
  }
  if (!openings.symmetric || !isSymmetricModel(model) || !rule.symmetryGroups) return;
  const free = { ...run.state, nextBoard: null, opening: null };
  for (const group of rule.symmetryGroups(free, run.grid, rule.legal(free, run.grid))) {
    const source = group.find(m => forecast.cells.has(index(m)));
    if (source) for (const move of group) forecast.cells.set(index(move), forecast.cells.get(index(source))!);
  }
}

function showForecast(run: Progress, forecast: Forecast, map: boolean) {
  if (map) {
    const groups = new Map<ModelPrediction, number[]>();
    for (const group of run.groups) {
      const cell = group.cells[0]!;
      const prediction = forecast.cells.get(cell);
      if (!prediction) throw Error('首步预测不完整');
      group.sample = { ...group.sample, prediction };
      const cells = groups.get(prediction) ?? [];
      cells.push(cell);
      groups.set(prediction, cells);
    }
    if (run.budget.neural?.mode === 'value') run.groupCells = [...groups.values()];
    return;
  }
  // 缓存代表可能不在当前首步范围内。按本次合法着顺序取最佳，平分时与引擎选同一着。
  const distinct = new Set<ModelPrediction>();
  let best = -Infinity, choice: ModelPrediction | undefined;
  for (const move of run.moves) {
    const prediction = forecast.cells.get(cellIndex(run.grid, move.board, move.cell));
    if (!prediction) throw Error('首步预测不完整');
    distinct.add(prediction);
    const [win, draw] = prediction.probabilities;
    if (win + draw / 2 > best) {
      best = win + draw / 2;
      choice = { ...prediction, opening: move };
    }
  }
  if (choice) {
    const first = run.groups[0]!;
    first.sample = { ...first.sample, prediction: { ...choice, visits: distinct.size } };
  }
}

function settled(sample: Sample, budget: WinRateBudget, goal: number): boolean {
  if (sample.tolerance === 0 || budget.neural?.mode === 'value' && sample.prediction) return true;
  return goal > 0 && sample.tolerance <= goal;
}

function nextGroup(run: Progress, goal: number) {
  for (let offset = 0; offset < run.groups.length; offset++) {
    const index = (run.cursor + offset) % run.groups.length;
    const group = run.groups[index]!;
    if (!settled(group.sample, run.budget, goal)) return { group, index };
  }
  return null;
}

class Analysis {
  readonly #listeners = new Set<(value: AnalysisSnapshot) => void>();
  readonly #cache = new Map<string, Progress>();
  #pending?: EstimateHandle;
  #host?: EstimateHost;
  #timer?: ReturnType<typeof setTimeout>;
  #started?: number;
  #lastUpdate = 0;
  #waiting = '';
  #ruleId?: string;
  #run?: Progress;
  #goal = 0;
  #error: string | null = null;

  #seed = randomUint32();

  constructor(private readonly kind: 'fairness' | 'heatmap') {}

  watch(rule: AnyRule, settings: Settings, budget: WinRateBudget, goal: number, active = true,
      waitFor?: (elapsed: number) => string): void {
    const map = this.kind === 'heatmap';
    const key = ruleKey(rule, settings, budget);
    const cached = this.#cache.get(key);
    // 收起的热力图只读取同一规则和预算的进度，不建局面、分组或启动线程。
    if (!active && !cached && (map || !budget.neural)) return this.stop(true);
    if (active && cached === this.#run && this.#started !== undefined && goal === this.#goal) return;
    this.#halt();
    if (this.#ruleId !== rule.meta.id) this.#release();
    this.#ruleId = rule.meta.id;
    this.#goal = goal;
    this.#error = null;
    const run = this.#run = cached ?? progress(rule, settings, budget, map);
    this.#cache.delete(key);
    this.#cache.set(key, run);
    if (this.#cache.size > 4) this.#cache.delete(this.#cache.keys().next().value!);
    const shared = budget.neural && forecastFor(rule, settings, budget.neural.model);
    const known = (m: Move) => shared?.cells.has(cellIndex(run.grid, m.board, m.cell));
    if (shared && !run.groups[0]?.sample.prediction && run.moves.every(known)) showForecast(run, shared, map);

    let waitingSince = 0;
    const sample = async () => {
      const next = nextGroup(run, goal);
      if (!next) return this.stop();
      // 只在完整批次之间让路。逐手验证一旦开始，先算完换边的两局。
      const reason = waitFor?.(waitingSince ? Date.now() - waitingSince : 0) ?? '';
      if (this.#waiting !== reason) {
        this.#waiting = reason;
        this.#emit();
      }
      if (reason) {
        waitingSince ||= Date.now();
        this.#timer = setTimeout(sample, 80);
        return;
      }
      waitingSince = 0;
      const { group, index } = next;
      const predict = budget.neural && !group.sample.prediction;
      const batch: WinRateBudget = predict ? {
        playouts: 0, timeLimitMs: 0, neural: { ...budget.neural!, mode: 'value', visits: 1 },
      } : budget;
      let job: EstimateHandle | undefined;
      try {
        const forecast = predict ? shared : undefined;
        const missing = forecast && run.moves.filter(m => !known(m));
        let elapsed = 0;
        if (missing?.length && forecast?.pending) {
          // 另一处正在预测。只等待自己的视图，不让一次收起或切换取消对方的任务。
          const waiting = this.#pending = { result: forecast.pending.result, cancel() {} };
          await waiting.result.catch(() => null);
          if (this.#pending === waiting) {
            this.#pending = undefined;
            this.#timer = setTimeout(sample, 0);
          }
          return;
        }
        if (!missing || missing.length) {
          const host = this.#host ??= createEstimateHost(rule.meta.id, this.kind);
          const state = missing ? { ...run.state, opening: missing }
            : group.move ? rule.apply(run.state, run.grid, group.move) : run.state;
          job = this.#pending = host.estimate({ settings, state, budget: batch, rngSeed: this.#seed++ >>> 0 });
          if (forecast) forecast.pending = job;
          const result = await job.result.finally(() => { if (forecast) forecast.pending = undefined; });
          if (job !== this.#pending || !result) return;
          elapsed = result.elapsedMs;
          if (forecast) cacheForecast(rule, run, forecast, result);
          else {
            group.sample = record(group.sample, result);
            run.cursor = (index + 1) % run.groups.length;
          }
        }
        if (forecast) showForecast(run, forecast, map);
        this.#pending = undefined;
        if (!nextGroup(run, goal)) return this.stop();
        if (Date.now() - this.#lastUpdate >= 120 || !map && predict) this.#emit();
        const rest = map ? Math.min(120, elapsed / 3)
          : predict ? 0 : Math.max(80, Math.min(1000, elapsed));
        this.#timer = setTimeout(sample, rest);
      } catch (error) {
        if (job !== this.#pending) return;
        this.#error = errorHint(error, '本次评估未完成，请重试。');
        this.stop();
      }
    };
    if (active && nextGroup(run, goal)) {
      this.#started = Date.now();
      this.#timer = setTimeout(sample, cached ? 0 : 200);
    } else this.#release();
    this.#emit();
  }

  #halt(): void {
    clearTimeout(this.#timer);
    this.#waiting = '';
    if (this.#started !== undefined) this.#run!.elapsed += Date.now() - this.#started;
    this.#started = undefined;
    this.#pending?.cancel();
    this.#pending = undefined;
  }

  #release(): void {
    this.#host?.dispose();
    this.#host = undefined;
  }

  stop(clear = false): void {
    this.#halt();
    this.#release();
    if (clear) {
      this.#run = undefined;
      this.#error = null;
    }
    this.#emit();
  }

  snapshot(): AnalysisSnapshot {
    const points: Sample[] = [];
    let covered = 0, done = 0;
    const run = this.#run;
    if (run) {
      for (const { sample, cells } of run.groups) {
        for (const i of cells) points[i] = sample;
        if (sample.tally.playouts || sample.prediction) covered += cells.length;
        if (settled(sample, run.budget, this.#goal)) done += cells.length;
      }
    }
    return {
      points, symmetry: run?.symmetry ?? [], groups: run?.groupCells ?? [],
      covered, settled: done, error: this.#error, waiting: this.#waiting,
      state: !run ? 'idle' : this.#error ? 'failed' : done === points.length ? 'complete'
        : this.#started === undefined ? 'paused' : 'running',
      elapsedMs: (run?.elapsed ?? 0) + (this.#started === undefined ? 0 : Date.now() - this.#started),
    };
  }

  subscribe(listener: (snapshot: AnalysisSnapshot) => void): () => void {
    this.#listeners.add(listener);
    listener(this.snapshot());
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    this.#lastUpdate = Date.now();
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) listener(snapshot);
  }
}

export const fairness = new Analysis('fairness');
export const heatmap = new Analysis('heatmap');
