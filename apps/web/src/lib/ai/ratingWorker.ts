import {
  assessMoves, projectAnalysis, refineAnalysis,
  type RatingAnalysis, type RatingOptions, type Settings, type WorkerRatingHost,
} from '@uttt/core';
import { initialBasis, initialPass, initialTiming, interrupt, mergedResult, type InitialResult, type QueuedStep } from './initialAnalysis';
import { recordProof, stableCheck, type Effort, type IdleJob } from './idleAnalysis';
import { distanceGoal, hasSteps, ratingPolicy } from './ratingSettings';

type Host = Pick<WorkerRatingHost, 'analyze' | 'prepare' | 'recheck' | 'extend' | 'cancel' | 'dispose'>;
type Position = Parameters<Host['analyze']>[0];

// 两种任务复用同一宿主。每次中断使旧请求失效，包括仍在准备或正在跨分支返回的片段。
export class RatingWorker {
  #host?: Host;
  #generation = 0;
  #cancelCheck?: () => void;
  started = 0;
  limitMs = 0;

  constructor(
    private readonly create: () => Host,
    private readonly before: (step: number) => Position,
    private readonly settings: () => Settings,
  ) {}

  interrupt(ticket?: QueuedStep, release = false) {
    this.#generation++;
    this.cancelCheck();
    if (release) {
      this.#host?.dispose();
      this.#host = undefined;
    } else this.#host?.cancel();
    const cost = ticket ? interrupt(ticket, this.started, performance.now()) : 0;
    this.started = 0;
    return cost;
  }

  cancelCheck() {
    this.#cancelCheck?.();
    this.#cancelCheck = undefined;
  }

  async initial(ticket: QueuedStep, options: RatingOptions, cached: InitialResult | undefined, refresh: boolean,
      budget: () => number, valid: () => boolean, estimating: (active: boolean) => void) {
    const generation = this.#generation;
    const host = this.#host ??= this.create();
    const basis = initialBasis(options);
    const goal = options.goal ?? 'steps';
    const pass = initialPass(cached, basis, goal, refresh);
    const proofOnly = pass === 'proof';
    if (pass === 'estimate') options = { ...options, proofNodes: 0 };
    const preparing = performance.now();
    await host.prepare(options, proofOnly);
    if (generation !== this.#generation || !valid()) return;
    const prepareMs = performance.now() - preparing;
    const state = this.before(ticket.step);
    const limitMs = this.limitMs = budget();
    this.started = performance.now();
    try {
      const result = await host.analyze(state, options, limitMs, proofOnly, estimating);
      if (generation !== this.#generation || !valid()) return;
      const elapsed = performance.now() - this.started;
      const timing = initialTiming(ticket, preparing, pass, options.share, elapsed);
      return { ...mergedResult(cached, result, goal, pass, basis), prepareMs, limitMs, timing };
    } finally {
      if (generation === this.#generation) this.started = 0;
    }
  }

  async extend(job: IdleJob, options: RatingOptions) {
    const { row, ms } = job;
    const generation = this.#generation;
    const host = this.#host ??= this.create();
    const state = this.before(row.step);
    const effort: Effort = row.effort ? { ...row.effort, visits: new Map(row.effort.visits) }
      : { visits: new Map(), nodes: 0, ms: 0, features: 0 };
    const started = performance.now();
    let raw: RatingAnalysis;
    if ('units' in job) {
      const task = host.recheck(state, { ...options, goal: distanceGoal(this.settings()) }, row.raw, job.units, ms);
      this.#cancelCheck = task.cancel;
      try {
        // 前台抢占时丢弃半轮，复查消耗仍计入上限。
        raw = await task.result ?? row.raw;
      } finally {
        if (this.#cancelCheck === task.cancel) this.#cancelCheck = undefined;
      }
      if (generation !== this.#generation) return;
      effort.aiMs = (effort.aiMs ?? 0) + (performance.now() - started);
      if (raw.units === job.units) {
        const policy = ratingPolicy(this.settings());
        effort.rounds = (effort.rounds ?? 0) + 1;
        const before = row.entry ?? assessMoves(row.visible, policy)[0];
        const view = projectAnalysis(raw, true, hasSteps(this.settings()));
        const next = assessMoves(view, policy).find(c => c.actual.id === before?.actual.id);
        const id = row.entry?.actual.id;
        const count = effort.checkedId === id ? effort.stable ?? 0 : 0;
        effort.stable = before && next && stableCheck(before, next, row.visible, view) ? count + 1 : 0;
        effort.checkedId = id;
      }
    } else {
      const proof = await host.extend(state, job.candidate, job.goal, ms);
      if (!proof || generation !== this.#generation) return;
      raw = refineAnalysis(row.raw, proof);
      recordProof(effort, proof, raw !== row.raw, proof.elapsedMs ?? 0);
    }
    return { raw, effort, cost: Math.max(1, performance.now() - started) };
  }
}
