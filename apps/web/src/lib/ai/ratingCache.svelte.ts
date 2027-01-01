import { SvelteMap } from 'svelte/reactivity';
import { projectAnalysis, assessMoves, type ProofGoal, type RatedStep, type RatingAnalysis, type Settings } from '@uttt/core';
import type { ReviewAction } from './gradeHistory';
import type { Effort } from './idleAnalysis';
import { changedResult, hasEvidence, needsDistances, type InitialResult } from './initialAnalysis';
import { distanceGoal, hasSteps, ratingPolicy } from './ratingSettings';

function reviewed(result: InitialResult, settings: () => Settings, action: ReviewAction = 'initial') {
  const { raw } = result;
  const empty = !hasEvidence(raw);
  const analysis = $derived(projectAnalysis(raw, true, hasSteps(settings())));
  const choices = $derived(assessMoves(analysis, ratingPolicy(settings())));
  const needsSteps = $derived(needsDistances(result, settings()['goal'] !== 'off', distanceGoal(settings())));
  // 一次只看一条分支。其他局面更新时复用本行，切换同一父局面的实着时再定位。
  let cached: RatedStep | undefined;
  function at(id: number) {
    if (cached?.actual.id === id && cached.choices === choices) return cached;
    const actual = choices.find(c => c.actual.id === id);
    return cached = actual && { analysis, choices, ...actual };
  }
  return { ...result, action, empty, at, get needsSteps() { return needsSteps; },
    get analysis() { return analysis; }, get choices() { return choices; } };
}

// 前缀只保存直接分析和实际消耗。反推、显示偏好与当前选择的实着都不写入原始结果。
export class RatingCache {
  readonly #rows = new SvelteMap<string, ReturnType<typeof reviewed>>();
  readonly #effort = new SvelteMap<string, Effort>();
  constructor(private readonly settings: () => Settings) {}

  get(key: string) { return this.#rows.get(key); }
  effort(key: string) { return this.#effort.get(key); }

  missing(key: string, retry = false) {
    const row = this.get(key);
    return !row || !!row.pendingChange || retry && row.empty || row.needsSteps;
  }

  retry(key: string) {
    const row = this.get(key);
    if (row && (row.empty || row.choices[0]?.reason === 'incomplete' || row.choices[0]?.reason === 'shallow')) {
      this.#rows.set(key, reviewed({ raw: row.raw, goal: row.goal, basis: row.basis, pendingChange: 'retry' }, this.settings));
    }
  }

  clear() {
    this.#rows.clear();
    this.#effort.clear();
  }

  reconfigure(basis: InitialResult['basis'], goal: ProofGoal) {
    for (const [prefix, row] of this.#rows) {
      const previous = changedResult(row, basis, goal);
      if (previous === row) continue;
      if (previous) this.#rows.set(prefix, reviewed(previous, this.settings, row.action));
      else this.#rows.delete(prefix);
      if (basis.source !== row.basis.source) this.#clearRechecks(prefix);
    }
  }

  publish(key: string, result: InitialResult, action?: ReviewAction) {
    if (result.timing?.pass !== 'proof' && !result.keptEstimate) this.#clearRechecks(key);
    this.#rows.set(key, reviewed(result, this.settings, action));
  }

  extend(key: string, before: RatingAnalysis, raw: RatingAnalysis, effort: Effort, ai: boolean) {
    const current = this.get(key);
    if (!current || current.pendingChange || current.raw !== before) return false;
    this.#effort.set(key, effort);
    if (raw !== before) this.#rows.set(key, reviewed({ raw, goal: current.goal, basis: current.basis,
      prepareMs: current.prepareMs, limitMs: current.limitMs, timing: current.timing,
      keptEstimate: current.keptEstimate && raw.units === before.units, retryStop: current.retryStop },
      this.settings, ai ? 'check' : current.action));
    return true;
  }

  #clearRechecks(prefix: string) {
    const effort = this.#effort.get(prefix);
    if (!effort?.aiMs) return;
    if (effort.ms) this.#effort.set(prefix, { ...effort, aiMs: undefined, rounds: undefined, stable: undefined, checkedId: undefined });
    else this.#effort.delete(prefix);
  }
}
