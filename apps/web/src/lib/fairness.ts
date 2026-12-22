import {
  addTally, emptyTally, randomUint32,
  type AnyRule, type EstimateHandle, type EstimateHost, type FairnessTally, type Settings,
} from '@uttt/core';
import { createEstimateHost } from './host';

export const FAIRNESS_BATCH = 2048;
const DEBOUNCE_MS = 250;

function fairnessKey(rule: AnyRule, settings: Settings, movePlayouts?: number): string {
  return JSON.stringify([rule.meta.id, rule.meta.version, movePlayouts, ...rule.settings().map(def => settings[def.key] ?? def.default)]);
}

export interface FairnessSnapshot extends FairnessTally {
  readonly state: 'idle' | 'running' | 'invalid' | 'failed';
  readonly busyMs: number;
  readonly collapsed: boolean;
  readonly error: string | null;
}

interface Progress {
  tally: FairnessTally;
  round: number;
  elapsed: number;
}

export class Fairness {
  readonly #listeners = new Set<(value: FairnessSnapshot) => void>();
  readonly #cache = new Map<string, Progress>();
  #pending?: EstimateHandle;
  #host?: EstimateHost;
  #timer?: ReturnType<typeof setTimeout>;
  #started?: number;
  #ruleId?: string;
  #key?: string;
  #progress: Progress = { tally: emptyTally(), round: 0, elapsed: 0 };
  #collapsed = true;
  #invalid = false;
  #error: string | null = null;

  constructor(
    private readonly createHost: (ruleId: string) => EstimateHost = id => createEstimateHost(id, 'fairness'),
    private readonly streamBase = randomUint32(),
  ) {}

  watch(rule: AnyRule, settings: Settings, movePlayouts?: number): void {
    const key = fairnessKey(rule, settings, movePlayouts);
    const resume = this.#key === key;
    if (resume && this.#started !== undefined) return;
    this.#halt();
    if (this.#ruleId !== rule.meta.id) this.#release();
    this.#ruleId = rule.meta.id;
    this.#key = key;
    this.#error = null;
    this.#invalid = false;
    this.#progress = this.#cache.get(key) ?? { tally: emptyTally(), round: 0, elapsed: 0 };
    this.#cache.delete(key);
    this.#cache.set(key, this.#progress);
    if (this.#cache.size > 4) this.#cache.delete(this.#cache.keys().next().value!);
    this.#started = Date.now();
    this.#emit();
    const begin = () => {
      try {
        const host = this.#host ??= this.createHost(rule.meta.id);
        this.#sample(host, settings, rule.create(settings), movePlayouts);
      } catch (error) {
        this.#fail(error);
      }
    };
    if (resume) begin();
    else this.#timer = setTimeout(begin, DEBOUNCE_MS);
  }

  #sample(host: EstimateHost, settings: Settings, state: unknown, movePlayouts?: number): void {
    const rngSeed = (this.streamBase + this.#progress.round++) >>> 0;
    const budget = movePlayouts ? { playouts: 2, timeLimitMs: 0, movePlayouts } : { playouts: FAIRNESS_BATCH, timeLimitMs: 0 };
    const job = host.estimate({ settings, state, rngSeed, budget });
    this.#pending = job;
    void job.result.then(result => {
      if (job !== this.#pending || !result) return;
      this.#pending = undefined;
      this.#progress.tally = addTally(this.#progress.tally, result);
      const rest = movePlayouts ? Math.min(1200, result.elapsedMs / 2) : 5 * result.elapsedMs;
      this.#timer = setTimeout(() => this.#sample(host, settings, state, movePlayouts), Math.max(90, rest));
      this.#emit();
    }, error => {
      if (job === this.#pending) this.#fail(error);
    });
  }

  #fail(error: unknown): void {
    this.#halt();
    this.#error = error instanceof Error ? error.message : String(error);
    this.#emit();
  }

  #halt(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#started !== undefined) this.#progress.elapsed += Date.now() - this.#started;
    this.#started = undefined;
    this.#pending?.cancel();
    this.#pending = undefined;
  }

  markInvalid(): void {
    this.#halt();
    this.#key = undefined;
    this.#progress = { tally: emptyTally(), round: 0, elapsed: 0 };
    this.#invalid = true;
    this.#error = null;
    this.#emit();
  }

  pause(): void {
    this.#halt();
    this.#emit();
  }

  toggleCollapsed(): void {
    this.#collapsed = !this.#collapsed;
    this.#emit();
  }

  #release(): void {
    this.#host?.dispose();
    this.#host = undefined;
  }

  stop(): void {
    this.pause();
    this.#release();
  }

  snapshot(): FairnessSnapshot {
    const { tally, elapsed } = this.#progress;
    return {
      ...tally,
      state: this.#invalid ? 'invalid' : this.#error !== null ? 'failed' : tally.playouts ? 'running' : 'idle',
      busyMs: tally.elapsedMs,
      elapsedMs: elapsed + (this.#started === undefined ? 0 : Date.now() - this.#started),
      collapsed: this.#collapsed,
      error: this.#error,
    };
  }

  subscribe(listener: (snapshot: FairnessSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) listener(snapshot);
  }
}

export const fairness = new Fairness();
