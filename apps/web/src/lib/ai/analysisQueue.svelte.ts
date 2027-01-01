import type { RatingOptions } from '@uttt/core';
import { enqueue, initialMs, nextStep, type QueuedStep } from './initialAnalysis';

export interface Job {
  step: number;
  prefix: string;
  hint: boolean;
  ticket: QueuedStep;
}

// 队列保留每一步第一次入队的时间。重估期间旧读数仍可见，进度只按本次任务计算。
export class AnalysisQueue {
  #items = $state.raw<QueuedStep[]>([]);
  #batch = $state(0);
  #remaining = $state(0);
  #refresh = $state(false);
  automatic = $state(false);
  paused = $state(false);
  error = $state('');
  readonly steps = $derived(this.#items.map(item => item.step));
  readonly pending = $derived(this.#items.length);
  readonly refresh = $derived(this.pending && this.#refresh ? { total: this.#batch, processed: this.#batch - this.pending } : null);
  readonly allocation = $derived(this.pending && this.#remaining > 0
    ? { left: this.#remaining, ms: this.#remaining / this.pending } : undefined);

  ticket(step: number) { return this.#items.find(item => item.step === step)!; }
  next(cursor: number) { return nextStep(this.steps, cursor); }
  spend(ms: number) { this.#remaining -= ms; }
  exhausted(options: RatingOptions) { return !!options.totalMs && this.#remaining <= 0; }
  budget(options: RatingOptions, hint: boolean, hintMs: number) {
    return initialMs(options, this.#remaining, this.pending, hint, hintMs);
  }

  begin(steps: readonly number[], automatic: boolean, refresh: boolean, totalMs: number) {
    const now = performance.now();
    this.#batch = steps.length;
    this.#items = steps.map(step => enqueue(step, now));
    this.automatic = automatic;
    this.#refresh = refresh;
    this.#remaining = totalMs;
    this.error = '';
    this.paused = false;
  }

  append(steps: readonly number[]) {
    const queued = new Set(this.steps);
    const added = steps.filter(i => !queued.has(i));
    if (!added.length) return;
    if (!this.pending) this.#refresh = false;
    this.#batch = this.pending ? this.#batch + added.length : added.length;
    const now = performance.now();
    this.#items = [...this.#items, ...added.map(step => enqueue(step, now))];
  }

  retain(keep: (step: number) => boolean) {
    this.#items = this.#items.filter(item => keep(item.step));
  }

  stop() {
    this.#items = [];
    this.error = '';
    this.paused = this.automatic = false;
  }
}
