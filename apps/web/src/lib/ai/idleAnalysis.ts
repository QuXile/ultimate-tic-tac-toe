import {
  CALIBRATION_MAX, LOSS_LIMITS, proofReached, STRONGEST,
  type Assessment, type Proof, type ProofGoal, type RatingAnalysis, type RatingCandidate, type RatingMethod,
} from '@uttt/core';

export type IdleGoal = 'rating' | ProofGoal;
export type Preference = 'balanced' | 'proof' | 'ai';

export interface Effort {
  ms: number;
  nodes: number;
  features: number;
  visits: Map<number, number>;
  stalled?: number;
  aiMs?: number;
  rounds?: number;
  stable?: number;
  checkedId?: number;
}

export interface IdleRow {
  step: number;
  prefix: string;
  raw: RatingAnalysis;
  visible: RatingAnalysis;
  entry?: Assessment;
  effort?: Effort;
}

type ProofJob = { row: IdleRow; candidate: RatingCandidate; ms: number; goal: ProofGoal };
type CheckJob = { row: IdleRow; units: number; ms: number };
export type IdleJob = ProofJob | CheckJob;

export interface Queue<T = IdleJob> {
  job?: T;
  total: number;
  done: number;
  stable: number;
  capped: number;
}

function queue<T>(total: number): Queue<T> {
  return { total, done: 0, stable: 0, capped: 0 };
}

function proofPhase(c: RatingCandidate, floor: number, needsGrade: boolean) {
  if (!c.exact) {
    if (needsGrade || c.high > floor) return 0;
    return c.high === floor ? 1 : 2;
  }
  if (c.low === floor && c.low !== .5) return 3;
  return proofReached(c, 'steps') ? 5 : 4;
}

function proofTarget({ visible, entry, effort }: IdleRow, goal: IdleGoal) {
  const { choices } = visible;
  const floor = Math.max(...choices.map(c => c.low));
  if (goal === 'rating' && (!entry || entry.exact) && choices.every(c => c.high <= floor)) return;
  const actual = entry?.actual.id;
  const seeking = goal === 'rating' ? 'outcome' : goal;
  let choice: RatingCandidate | undefined;
  let priority = Infinity, phase = 0;
  for (const c of choices) {
    if (proofReached(c, seeking)) continue;
    // 实着若已保和，只需要排查仍可能取胜的落点。低于已知下限的候选不会改变最优结果。
    const played = c.id === actual, favorite = c === choices[0];
    const needsGrade = played && !entry?.exact;
    if (goal === 'rating' && c.high <= floor && !needsGrade) continue;
    const impact = proofPhase(c, floor, needsGrade);
    const cost = impact * 3 + (played ? 0 : favorite ? 1 : 2) + (effort?.visits.get(c.id) ?? 0) * 2;
    if (cost < priority) { choice = c; priority = cost; phase = impact; }
  }
  if (choice) return { id: choice.id, phase, goal: seeking };
}

export function nextProof(rows: IdleRow[], focus: number, goal: IdleGoal, limit: number) {
  const result = queue<ProofJob>(rows.length);
  let last = 0;
  let priority = Infinity;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    const target = proofTarget(row, goal);
    if (!target) { result.done++; continue; }
    const { step, effort, raw } = row;
    const spent = effort?.ms ?? 0;
    if (limit && spent >= limit) { result.capped++; continue; }
    last ||= step;
    const distance = last - step;
    // 当前步先试一批。之后从最后一个仍需证明的步骤往前排，久算无进展就暂时让位。
    const order = step === focus && !spent ? -6 : distance * 2.4 - (step === focus ? 6 : 0);
    const rank = order + target.phase * .7 + spent / 480 + Math.min(effort?.stalled ?? 0, 9) * .35;
    if (rank >= priority) continue;
    // 反推只影响本分支的优先级，原生搜索始终从直接证明恢复。
    const candidate = raw.choices.find(c => c.id === target.id)!;
    const slice = Math.min(40, 24 + (effort?.visits.get(target.id) ?? 0) * 8);
    result.job = { row, candidate, ms: limit ? Math.min(slice, limit - spent) : slice, goal: target.goal };
    priority = rank;
  }
  return result;
}

export function recordProof(effort: Effort, proof: Proof, changed: boolean, ms: number) {
  effort.ms += ms;
  effort.nodes += proof.nodes;
  effort.features |= proof.features ?? 0;
  if (changed) effort.stable = 0;
  effort.stalled = changed ? 0 : (effort.stalled ?? 0) + 1;
  proof.bounds.forEach((_, id) => effort.visits.set(id, (effort.visits.get(id) ?? 0) + 1));
}

function checkPriority({ visible, entry }: IdleRow) {
  const [best, rival] = visible.choices;
  if (!best || !rival || visible.equivalent || entry?.exact && entry.actual.exact) return 5;
  if (entry?.reason === 'unstable' || entry?.reason === 'incomplete' || entry?.reason === 'shallow') return 0;
  if (entry?.reason === 'conflict' && entry.actual.exact) return 4;
  const loss = entry?.loss;
  if (entry?.brilliant || typeof loss === 'number' && LOSS_LIMITS.some(n => Math.abs(n - loss * 100) <= 1.5)) return 1;
  if ((best.score ?? 1) - (rival.score ?? 0) <= .05 || entry?.grade === 'unrated') return 2;
  return 3;
}

export function nextRecheck(rows: IdleRow[], focus: number, method: RatingMethod, factor: number, limit: number, stopStable: boolean) {
  const result = queue<CheckJob>(rows.length);
  const mcts = method.engine === 'mcts';
  const maximum = mcts ? Math.min(STRONGEST.iterations, method.iterations * factor)
    : Math.min(STRONGEST.visits, method.visits * factor);
  if (!maximum) return result;
  let priority = Infinity;
  for (const row of rows) {
    const { visible, raw, effort } = row;
    if (visible.proved === visible.choices.length) { result.done++; continue; }
    if (stopStable && (effort?.stable ?? 0) >= 2 && effort?.checkedId === row.entry?.actual.id && row.entry?.grade !== 'unrated') {
      result.stable++;
      continue;
    }
    const ms = limit - (effort?.aiMs ?? 0);
    const cap = mcts && raw.choices.some(c => c.correction) ? Math.min(maximum, CALIBRATION_MAX * 2) : maximum;
    // 最后一轮只多出八分之一以内时，直接算到上限，避免重做强度相近的整轮。
    const doubled = Math.max(mcts ? 128 : 4, raw.units * 2);
    const units = doubled * 1.125 >= cap ? cap : doubled;
    if (ms <= 0 || units <= raw.units) { result.capped++; continue; }
    const rank = (row.step === focus ? -3 : 0) + checkPriority(row) + 2 * (effort?.rounds ?? 0);
    if (rank <= priority) {
      result.job = { row, units, ms };
      priority = rank;
    }
  }
  return result;
}

// 稳定只用来决定是否值得再算，不改变估计或证明。
export function stableCheck(before: Assessment, after: Assessment) {
  if (!before.best || !after.best || before.best.id !== after.best.id ||
    before.grade !== after.grade || after.grade === 'unrated' || before.brilliant !== after.brilliant) return false;
  if (typeof before.loss === 'number' && typeof after.loss === 'number' && Math.abs(before.loss - after.loss) > .01) return false;
  const steady = (a: RatingCandidate, b: RatingCandidate) => a.id === b.id && a.estimate !== undefined &&
    b.estimate !== undefined && Math.abs(a.estimate - b.estimate) <= .01 &&
    b.first !== undefined && b.second !== undefined && Math.abs(b.first - b.second) <= .025;
  return steady(before.actual, after.actual) && steady(before.best, after.best);
}

// 用实际耗时结算。求解切片比一轮估算长时，保留差额，避免小预算下求解挤占 AI。
export function proofBalance(balance: number, ai: boolean, ms: number, preference: Preference) {
  if (!ai) return Math.max(-40, balance - ms);
  const ratio = preference === 'ai' ? 1 / 3 : preference === 'proof' ? 3 : 1;
  return Math.min(1200 * ratio, balance + ms * ratio);
}
