import {
  addTally,
  noteKeyAfter,
  branchLength,
  forkPoint,
  branchMoves,
  budgetIsOff,
  decidedRate,
  position,
  type AnyRule,
  type Archive,
  type EstimateHandle,
  type EstimateHost,
  type Grid,
  type Outcome,
  type WinRateBudget,
  type WinRateEstimate,
} from '@uttt/core';
import type { WinRateHidden } from '../decide';
import { ratePending } from '../decide/rate';
import { createEstimateHost } from '../host';

interface EstimateInput {
  readonly rule: AnyRule;
  readonly archive: Archive;
  readonly grid: Grid;
  readonly hidden: WinRateHidden;
}

interface EstimateSchedulerOptions {
  readonly createHost?: (ruleId: string) => EstimateHost;
  readonly onChange?: () => void;
  readonly onError?: (error: unknown) => void;
}

function paired(budget: WinRateBudget) {
  return !!budget.movePlayouts || budget.neural?.mode === 'verify';
}

export class EstimateScheduler {
  constructor(private readonly options: EstimateSchedulerOptions = {}) {}
  #ruleId: string | null = null;
  #host: EstimateHost | null = null;
  #limit = 512;
  readonly #cache = new Map<string, { rate: WinRateEstimate; wall: number }>();
  #levels?: Archive['levels'];
  #moves: string[] = [];
  #keys: string[] = [];
  #budget: WinRateBudget = { playouts: 0, timeLimitMs: 0 };

  #rates: (WinRateEstimate | undefined)[] = [];
  #walls: (number | undefined)[] = [];
  #branch = '';
  #inFlight: { readonly handle: EstimateHandle; readonly target: number; readonly key: string } | null = null;

  reset(ruleId: string, maxMoves: number, budget: WinRateBudget): void {
    this.dispose();
    this.#ruleId = ruleId;
    this.#cache.clear();
    this.#limit = Math.max(512, maxMoves + 64);
    this.#budget = budget;
    this.drop();
  }

  setBudget(budget: WinRateBudget): void {
    if (JSON.stringify(this.#budget) === JSON.stringify(budget)) return;
    if (budgetIsOff(budget) || this.#budget.neural?.model !== budget.neural?.model) this.dispose();
    else {
      this.#inFlight?.handle.cancel();
      this.#inFlight = null;
    }
    if (paired(budget) && JSON.stringify({ ...this.#budget, playouts: budget.playouts }) === JSON.stringify(budget)) {
      for (const item of this.#cache.values()) {
        if ('targetGames' in item.rate) item.rate = { ...item.rate, targetGames: budget.playouts };
      }
    } else this.#cache.clear();
    this.#budget = budget;
    this.drop();
  }

  drop(): void {
    this.#rates.length = this.#walls.length = 0;
    this.#levels = undefined;
    this.#moves = [];
    this.#keys = [];
  }

  sync(archive: Archive, outcome: Outcome | null = null): void {
    if (this.#levels !== archive.levels || this.#branch !== archive.branch) this.#indexBranch(archive);
    if (outcome && outcome.kind !== 'aborted' && !budgetIsOff(this.#budget) && !this.#rates[archive.cursor]) {
      this.#store(archive.cursor, this.#keys[archive.cursor]!, decidedRate(outcome), 0);
    }
  }

  #indexBranch(archive: Archive): void {
    const moves = branchMoves(archive);
    let common = 0;
    while (common < moves.length && moves[common] === this.#moves[common]) common++;

    // 同一分支撤销后能改走。前缀以完整走法匹配，步号和分支名都不能单独标识局面。
    const keep = this.#keys.length ? common + 1 : 0;
    this.#keys.length = this.#rates.length = this.#walls.length = keep;
    for (let i = keep; i <= moves.length; i++) {
      const key = i ? noteKeyAfter(this.#keys[i - 1]!, moves[i - 1]!) : '';
      const cached = this.#cache.get(key);
      this.#keys.push(key);
      this.#rates.push(cached?.rate);
      this.#walls.push(cached?.wall);
    }
    const task = this.#inFlight;
    if (task && (archive.branch !== this.#branch || this.#keys[task.target] !== task.key)) {
      this.#inFlight = null;
      task.handle.cancel();
    }
    this.#levels = archive.levels;
    this.#branch = archive.branch;
    this.#moves = moves;
  }

  get rates(): readonly (WinRateEstimate | undefined)[] {
    return this.#rates;
  }

  get walls(): readonly (number | undefined)[] {
    return this.#walls;
  }

  pump(input: EstimateInput): void {
    if (budgetIsOff(this.#budget) || input.hidden === 'idle') return;
    const ruleId = this.#ruleId;
    if (ruleId === null) return;

    const target = this.#pickRate(input);
    const duel = paired(this.#budget);
    if (this.#inFlight) {
      if (!duel || this.#inFlight.target === target) return;
      this.#inFlight.handle.cancel();
      this.#inFlight = null;
    }
    if (target === null) return;

    const { archive } = input;
    const key = this.#keys[target]!;

    const startedAt = Date.now();

    let handle: EstimateHandle;
    try {
      this.#host ??= (this.options.createHost ?? createEstimateHost)(ruleId);
      handle = this.#host.estimate({
        settings: archive.config.settings,
        state: position(input.rule, archive, input.grid, target),
        budget: duel ? { ...this.#budget, playouts: 2 } : this.#budget,
      });
    } catch (error) {
      this.options.onError?.(error);
      return;
    }

    this.#inFlight = { handle, target, key };
    void handle.result.then(
      (estimate) => {
        if (this.#inFlight?.handle !== handle) return;
        this.#inFlight = null;

        if (estimate) {
          let wall = Date.now() - startedAt;
          let rate = estimate;
          if (duel && !estimate.decided && !('probabilities' in estimate)) {
            if (estimate.playouts !== 2) {
              this.options.onError?.(new Error('未收到完整的换边对局，本组未计入。'));
              return;
            }
            const previous = this.#cache.get(key);
            if (previous) wall += previous.wall;
            const tally = previous && !('probabilities' in previous.rate) ? addTally(previous.rate, estimate) : estimate;
            rate = { ...estimate, ...tally, targetGames: this.#budget.playouts };
          }
          this.#store(target, key, rate, wall);
        }
        this.options.onChange?.();
      },
      (error: unknown) => {
        if (this.#inFlight?.handle !== handle) return;
        this.#inFlight = null;
        this.options.onError?.(error);
      },
    );
  }

  #store(target: number, key: string, rate: WinRateEstimate, wall: number): void {
    this.#cache.set(key, { rate, wall });
    if (this.#cache.size > this.#limit) this.#cache.delete(this.#cache.keys().next().value!);
    if (this.#keys[target] === key) {
      this.#rates[target] = rate;
      this.#walls[target] = wall;
    }
  }

  dispose(): void {
    this.#host?.dispose();
    this.#host = null;

    this.#inFlight = null;
  }

  #pickRate({ archive, hidden }: EstimateInput): number | null {
    const length = hidden === 'trial' ? forkPoint(archive) : branchLength(archive);
    const cursor = Math.min(archive.cursor, length);
    const missing = (pos: number) => pos >= 0 && pos <= length && ratePending(this.#rates[pos]);

    if (missing(cursor)) return cursor;
    for (let distance = 1; distance <= length; distance += 1) {
      const ahead = cursor + distance;
      if (missing(ahead)) return ahead;
      const behind = cursor - distance;
      if (missing(behind)) return behind;
    }
    return null;
  }
}
