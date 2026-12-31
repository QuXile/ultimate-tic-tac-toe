import {
  CALIBRATION_MAX, LOSS_LIMITS, proofReached, STRONGEST,
  type Assessment, type Proof, type ProofGoal, type RatingAnalysis, type RatingCandidate, type RatingMethod,
} from '@uttt/core';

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

// 界面只随队列启停变化。调度器可在两类任务和不同步骤间频繁轮换。
export function queueLabel(ai?: Queue, proof?: Queue, step?: number) {
  if (!ai?.job && !proof?.job) return '';
  const scope = step ? '第 ' + step + ' 步 · ' : '';
  if (ai?.job && proof?.job) return step ? scope + '复查与求解' : 'AI 复查与求解';
  return scope + (ai?.job ? 'AI 复查' : '精确求解');
}

// 进度表示队列处理量，达到时间上限也会停止，但不算求解达标。
export function processed(q: Queue) {
  return q.done + q.stable + q.capped;
}

// 只有两个队列都停止后才能给出结论。稳定是 AI 提前停止的理由，不能写成求解达标。
export function queueResult(...tasks: (Queue | undefined)[]) {
  const active = tasks.filter((q): q is Queue => !!q?.total);
  if (!active.length || active.some(q => q.job || processed(q) < q.total)) return '';
  if (active.some(q => q.capped)) return '已达上限';
  return active.some(q => q.stable) ? '已稳定' : '已达标';
}

function proofPhase(c: RatingCandidate, floor: number, needsGrade: boolean) {
  if (!c.exact) {
    if (needsGrade || c.high > floor) return 0;
    return c.high === floor ? 1 : 2;
  }
  if (c.low === floor && c.low !== .5) return 3;
  return proofReached(c, 'steps') ? 5 : 4;
}

function proofTarget({ visible, entry, effort }: IdleRow, goal: ProofGoal) {
  const { choices } = visible;
  const floor = Math.max(...choices.map(c => c.low));
  const actual = entry?.actual.id;
  let choice: RatingCandidate | undefined;
  let priority = Infinity, phase = 0;
  for (const c of choices) {
    if (proofReached(c, goal)) continue;
    // 先查实着和仍可能改变最优结果的落点，再补其他候选与步数。
    const played = c.id === actual, favorite = c === choices[0];
    const needsGrade = played && !entry?.actual.exact;
    const impact = proofPhase(c, floor, needsGrade);
    const cost = impact * 3 + (played ? 0 : favorite ? 1 : 2) + (effort?.visits.get(c.id) ?? 0) * 2;
    if (cost < priority) { choice = c; priority = cost; phase = impact; }
  }
  if (choice) return { id: choice.id, phase, goal: phase === 0 ? 'outcome' as const : goal };
}

export function nextProof(rows: IdleRow[], focus: number, goal: ProofGoal, limit: number) {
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
  effort.stalled = changed ? 0 : (effort.stalled ?? 0) + 1;
  proof.bounds.forEach((_, id) => effort.visits.set(id, (effort.visits.get(id) ?? 0) + 1));
}

function checkPriority({ visible, entry }: IdleRow) {
  if (!entry?.ai || entry.ai.unstable) return 0;
  if (entry.brilliant || entry.critical || LOSS_LIMITS.some(n => Math.abs(n - entry.ai!.loss * 100) <= 1.5)) return 1;
  let best = -Infinity, next = -Infinity;
  for (const { estimate } of visible.choices) {
    if (estimate === undefined) return 0;
    if (estimate > best) { next = best; best = estimate; }
    else if (estimate > next) next = estimate;
  }
  return best - next <= .05 ? 2 : 3;
}

export function nextRecheck(rows: IdleRow[], focus: number, method: RatingMethod, limit: number) {
  const result = queue<CheckJob>(rows.length);
  const mcts = method.engine === 'mcts';
  const maximum = mcts ? Math.min(STRONGEST.iterations, method.iterations * 8)
    : Math.min(STRONGEST.visits, method.visits * 8);
  if (!maximum) return result;
  let priority = Infinity;
  for (const row of rows) {
    const { visible, raw, effort } = row;
    // 复核缺失、两轮分歧、临界评级和特殊着法才需要复查。已启动的复查按稳定性停算。
    if (visible.choices.length < 2 || visible.equivalent || raw.choices.every(c => c.steps === 1) ||
        !mcts && !raw.units && raw.choices.every(c => c.second !== undefined)) { result.done++; continue; }
    const need = checkPriority(row);
    if (need > 1 && !effort?.rounds && row.entry?.ai?.checks) { result.done++; continue; }
    if ((effort?.stable ?? 0) >= 2 && effort?.checkedId === row.entry?.actual.id && !!row.entry?.ai && !row.entry.ai.unstable) {
      result.stable++;
      continue;
    }
    const ms = limit - (effort?.aiMs ?? 0);
    const cap = mcts && raw.choices.some(c => c.correction) ? Math.min(maximum, CALIBRATION_MAX * 2) : maximum;
    // 最后一轮只多出八分之一以内时，直接算到上限，避免重做强度相近的整轮。
    const doubled = Math.max(mcts ? 128 : 4, raw.units * 2);
    const units = doubled * 1.125 >= cap ? cap : doubled;
    if (ms <= 0 || units <= raw.units) { result.capped++; continue; }
    const rank = (row.step === focus ? -3 : 0) + need + 2 * (effort?.rounds ?? 0);
    if (rank <= priority) {
      result.job = { row, units, ms };
      priority = rank;
    }
  }
  return result;
}

// 稳定只用来决定是否值得再算，不改变估计或证明。
export function stableCheck(before: Assessment, after: Assessment, old: RatingAnalysis, current: RatingAnalysis) {
  if (!before.ai || !after.ai || before.ai.leader !== after.ai.leader ||
      before.ai.grade !== after.ai.grade || after.ai.unstable || before.brilliant !== after.brilliant || !!before.critical !== !!after.critical ||
      Math.abs(before.ai.loss - after.ai.loss) > .01) return false;
  const steady = (a: RatingCandidate | undefined, b: RatingCandidate | undefined) => a && b && a.id === b.id &&
    a.estimate !== undefined && b.estimate !== undefined && Math.abs(a.estimate - b.estimate) <= .01 &&
    b.first !== undefined && b.second !== undefined && Math.abs(b.first - b.second) <= .025;
  const id = after.ai.leader;
  return !!(steady(before.actual, after.actual) &&
    steady(old.choices.find(c => c.id === id), current.choices.find(c => c.id === id)));
}

// 先核实实着。两路都有任务时按实耗约给求解四分之三的时间，保留上一轮差额。
export function proofBalance(balance: number, ai: boolean, ms: number) {
  if (!ai) return Math.max(-40, balance - ms);
  return Math.min(3600, balance + ms * 3);
}
