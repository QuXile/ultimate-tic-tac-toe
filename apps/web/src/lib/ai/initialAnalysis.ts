import {
  proofAnalysis, proofReached, retainProofs,
  type ProofGoal, type RatingAnalysis, type RatingMethod, type RatingOptions,
} from '@uttt/core';

export interface InitialResult {
  raw: RatingAnalysis;
  goal: ProofGoal;
  basis: InitialBasis;
  pendingChange?: 'method' | 'limit' | 'proof' | 'retry';
  keptEstimate?: boolean;
  prepareMs?: number;
  limitMs?: number;
  timing?: InitialTiming;
  retryStop?: RatingAnalysis['estimateStop'];
}

export interface QueuedStep {
  step: number;
  queuedAt: number;
  interruptions: number;
  interruptedMs: number;
}

export function enqueue(step: number, now: number): QueuedStep {
  return { step, queuedAt: now, interruptions: 0, interruptedMs: 0 };
}

export function interrupt(ticket: QueuedStep, started: number, now: number) {
  const cost = started ? Math.max(0, now - started) : 0;
  if (cost) {
    ticket.interruptions++;
    ticket.interruptedMs += cost;
  }
  return cost;
}

export function initialTiming(ticket: QueuedStep, preparing: number, pass: InitialPass, share: number, elapsedMs: number) {
  const { queuedAt, interruptions, interruptedMs } = ticket;
  return { interruptions, interruptedMs, waitMs: Math.max(0, preparing - queuedAt - interruptedMs), pass, share, elapsedMs };
}

export type InitialTiming = ReturnType<typeof initialTiming>;
export type InitialPass = 'both' | 'proof' | 'estimate';

// 只有估分可比较时才保留上次读数。计算量改变后也要明确标出当前仍是旧表。
export function estimateSource(method: RatingMethod) {
  return method.engine === 'mcts' ? method.strategy
    : JSON.stringify([method.model, method.exploration, method.visits > 0, method.symmetric]);
}

// 记录各步骤实际尝试过的设置。并行顺序、求解占比只影响下一次调度。
// 追查步数单独按已知界限判断，无须让只看胜负的任务失效。
export function initialBasis({ method, proofNodes, stepMs, totalMs }: RatingOptions) {
  return { source: estimateSource(method), estimate: JSON.stringify(method), proofNodes, stepMs, totalMs };
}
type InitialBasis = ReturnType<typeof initialBasis>;

function timeChanged(a: InitialBasis, b: InitialBasis) {
  return a.stepMs !== b.stepMs || a.totalMs !== b.totalMs;
}

function requireProof(row: InitialResult, next: InitialBasis, goal: ProofGoal) {
  return next.proofNodes > 0 && (timeChanged(row.basis, next) || next.proofNodes > row.basis.proofNodes)
    && !row.raw.choices.every(c => proofReached(c, goal));
}

export function changedResult(row: InitialResult, next: InitialBasis, goal: ProofGoal): InitialResult | undefined {
  const { basis, raw } = row;
  if (basis.source !== next.source) {
    if (!raw.nodes && !raw.equivalent && !raw.choices.some(c => c.low > 0 || c.high < 1)) return;
    return { raw: proofAnalysis(raw), goal: row.goal, basis: { ...basis, source: next.source, estimate: '' }, pendingChange: 'method' };
  }
  const pendingChange = !basis.estimate ? 'method'
    : basis.estimate !== next.estimate || timeChanged(basis, next) ? 'limit'
    : requireProof(row, next, goal) ? 'proof' : row.pendingChange === 'retry' ? 'retry' : undefined;
  if (pendingChange === row.pendingChange) return row;
  return { raw, basis, goal: row.goal, pendingChange, keptEstimate: row.keptEstimate,
    prepareMs: row.prepareMs, limitMs: row.limitMs, timing: row.timing, retryStop: row.retryStop };
}

export function needsDistances(row: InitialResult, enabled: boolean, goal: ProofGoal) {
  return enabled && (row.goal === 'outcome' && goal !== 'outcome' || row.goal === 'steps' && goal === 'full') &&
    row.raw.choices.some(c => c.exact && !proofReached(c, goal));
}

export function initialPass(row: InitialResult | undefined, next: InitialBasis,
    goal: ProofGoal, refresh: boolean): InitialPass {
  if (!next.proofNodes) return 'estimate';
  if (!row) return 'both';
  if (refresh && !row.pendingChange) return 'estimate';
  const steps = needsDistances(row, true, goal);
  if (!row.pendingChange && steps || row.pendingChange === 'proof') return 'proof';
  if ((row.pendingChange === 'limit' || row.pendingChange === 'method') &&
      !steps && !requireProof(row, next, goal)) return 'estimate';
  return 'both';
}

// 预设和数字输入只预演已有结果的去留，沿用实际调度的判定，既不发布也不排队。
export function reviewImpact(rows: readonly (InitialResult | undefined)[], options: RatingOptions) {
  const next = initialBasis(options), goal = options.goal ?? 'steps';
  const counts = { kept: 0, estimate: 0, proof: 0, both: 0 };
  for (const row of rows) {
    if (!row || !hasEvidence(row.raw)) continue;
    const updated = changedResult(row, next, goal);
    if (updated && !updated.pendingChange && !needsDistances(updated, !!next.proofNodes, goal)) counts.kept++;
    else counts[initialPass(updated, next, goal, false)]++;
  }
  return counts;
}

export function hasEvidence(raw: RatingAnalysis) {
  return raw.choices.length === 1 || raw.equivalent || raw.choices.some(c => c.estimate !== undefined || c.low > 0 || c.high < 1);
}

function verified(raw: RatingAnalysis) {
  return raw.choices.every(c => c.estimate !== undefined && (c.first === undefined || c.second !== undefined));
}

export function mergedResult(previous: InitialResult | undefined, result: RatingAnalysis, goal: ProofGoal,
    pass: InitialPass, basis: InitialBasis): InitialResult {
  if (!previous) return { raw: result, goal, basis };
  const old = previous.raw;
  const keep = pass === 'proof' || old.choices.some(c => c.rates) &&
    (!result.choices.some(c => c.rates) || verified(old) && !verified(result)
      || old.choices.every(c => c.estimate !== undefined) && result.choices.some(c => c.estimate === undefined));
  // 过期和截断的半轮不能替换已有的完整估计。两个方向都合入对方的证明。
  const raw = keep ? retainProofs(old, result) : retainProofs(result, old);
  if (pass === 'estimate') {
    raw.nodes = old.nodes;
    raw.features = old.features;
    raw.searched = old.searched;
    raw.proofMs = old.proofMs;
    raw.proofStop = old.proofStop;
  } else if (pass === 'proof' || keep) {
    raw.nodes = old.nodes + result.nodes;
    raw.features = (old.features ?? 0) | (result.features ?? 0);
    raw.proofMs = (old.proofMs ?? 0) + (result.proofMs ?? 0);
    raw.proofStop = result.proofStop;
    raw.searched = result.searched ?? old.searched;
  }
  if (keep || pass === 'estimate') raw.elapsedMs = old.elapsedMs + result.elapsedMs;
  raw.timedOut = raw.estimateStop === 'time' || raw.proofStop === 'time';
  // 只补估分时，仍记得曾尝试过的更高求解量。时间上限改变时不跨上限推断。
  if (pass === 'estimate' && !timeChanged(previous.basis, basis))
    basis = { ...basis, proofNodes: previous.basis.proofNodes };
  return { raw, basis, goal: pass === 'estimate' ? previous.goal : goal,
    keptEstimate: pass === 'proof' ? previous.keptEstimate : keep,
    retryStop: pass === 'proof' ? previous.retryStop : keep ? result.estimateStop : undefined };
}

export function initialMs(options: RatingOptions, remaining: number, pending: number, hint: boolean, hintMs: number) {
  if (!options.totalMs) return options.stepMs;
  if (hint) return hintMs;
  return Math.max(.001, remaining / Math.max(1, pending));
}

export function nextStep(queue: readonly number[], cursor: number) {
  return queue.includes(cursor) ? cursor : queue.at(-1);
}

export interface AnalysisPath {
  scope: string;
  method: string;
  branch: string;
  prefixes: readonly string[];
  goal: ProofGoal;
  automatic: string;
}

// 调度只跟踪真实走法和计算参数。翻页、悬浮、切换胜率读法与标记都不重新排队。
export function pathChange(previous: AnalysisPath | undefined, current: AnalysisPath) {
  const reset = previous?.scope !== current.scope;
  const reconfigure = previous?.method !== current.method;
  const goalChanged = previous?.goal !== current.goal;
  const expand = goalChanged && (previous?.goal === 'outcome' || current.goal === 'full');
  const length = previous?.prefixes.length ?? 1;
  const changed = reset || reconfigure || previous?.branch !== current.branch ||
    previous.prefixes[length - 1] !== current.prefixes[length - 1];
  const refill = !!current.automatic && (changed || expand || previous.automatic !== current.automatic);
  return { reset, reconfigure, goalChanged, expand, changed, refill,
    appended: current.prefixes.length > length, endManual: changed || current.prefixes.length !== length };
}
