import type { ModelPrediction } from './types';
import { earliest, latest, mergeDistance, replyDistance, type Distance } from './distance';

export type Probabilities = ModelPrediction['probabilities'];

export const GRADE_NAMES = {
  best: '最佳', excellent: '优秀', good: '良好', inaccuracy: '不精确',
  mistake: '失误', blunder: '严重失误', forced: '强制', equal: '同结果', unrated: '未定',
} as const;
export type Grade = keyof typeof GRADE_NAMES;
export const LOSS_LIMITS = [2, 5, 10, 20] as const;

export type RatingMethod =
  | { engine: 'mcts'; strategy: string; iterations: number; weakIterations: number }
  | { engine: 'gnn'; model: string; symmetric: boolean; visits: number; exploration: number };

export type ProofGoal = 'outcome' | 'steps' | 'full';

export interface RatingOptions {
  method: RatingMethod;
  proofNodes: number;
  goal?: ProofGoal;
  share: number;
  stepMs: number;
  totalMs: number;
}

export interface RatingPolicy {
  distances?: boolean;
  reversal: number;
  tolerance: number;
}

interface Scores {
  rates?: Probabilities;
  msPerPlayout?: number;
  correction?: { rates: Probabilities; estimate: number; first: number; second?: number };
  rawRates?: Probabilities;
  weak?: number;
  impressions?: number[];
  estimate?: number;
  first?: number;
  second?: number;
}

export interface Estimates {
  equivalent?: boolean;
  values: Scores[];
  proven?: [score: number, steps?: Distance][];
  units: number;
  weakUnits: number;
}

export interface Proof {
  elapsedMs?: number;
  timedOut?: boolean;
  bounds: ([low: number, high: number, steps?: Distance] | undefined)[];
  nodes: number;
  features?: number;
  searched?: number;
}

export interface RatingCandidate extends Scores {
  id: number;
  low: number;
  high: number;
  score?: number;
  exact: boolean;
  steps?: Distance;
  propagated?: boolean;
}

export type ProofSeed = Pick<RatingCandidate, 'id' | 'low' | 'high' | 'steps'> & { trail?: Uint8Array };

export interface RatingAnalysis {
  timedOut?: boolean;
  equivalent?: boolean;
  choices: RatingCandidate[];
  proved: number;
  features?: number;
  searched?: number;
  nodes: number;
  units: number;
  weakUnits: number;
  elapsedMs: number;
}

type Reason = 'symmetric' | 'equal' | 'flat' | 'shallow' | 'unstable' | 'incomplete' | 'conflict';
export interface Assessment {
  actual: RatingCandidate;
  best?: RatingCandidate;
  grade: Grade;
  brilliant: boolean;
  tempo?: 'fastest' | 'longest';
  /** 评级是否成立，与落点胜负、损失精度各自独立。 */
  exact: boolean;
  /** 计分时存同轮 AI 分差或已证损失。区间不能当成确值参与统计。 */
  loss: number | { low: number; high: number } | null;
  reason?: Reason;
  checks?: readonly [number, number];
}

export interface RatedStep extends Assessment {
  analysis: RatingAnalysis;
  choices: Assessment[];
}

function candidate(id: number, data: Scores, low: number, high: number, steps?: Distance): RatingCandidate {
  if (low > high) throw Error('同一局面的终局证明冲突，请重新分析。');
  const exact = low === high;
  const bound = (v?: number) => v === undefined ? undefined : Math.max(low, Math.min(high, v));
  return { id, ...data, low, high, exact, steps, score: exact ? low : bound(data.estimate ?? data.weak) };
}

function timing(c: RatingCandidate) {
  return !c.steps || c.score === .5 ? 0 : c.score === 1 ? 1 / latest(c.steps) : earliest(c.steps);
}

function compare(a: RatingCandidate, b: RatingCandidate) {
  // 建议受证明约束。同分先看能保证的结果，再看是否仍可能更好。
  return (b.score ?? b.low) - (a.score ?? a.low) || b.low - a.low || b.high - a.high ||
    timing(b) - timing(a) || a.id - b.id;
}

// 仅在所有合法着法都对称等价时共享证明。未验证对称性的网络仍各自预测。
function summarize(choices: RatingCandidate[], equivalent?: boolean) {
  if (equivalent) {
    const low = Math.max(...choices.map(c => c.low)), high = Math.min(...choices.map(c => c.high));
    const steps = choices.reduce<RatingCandidate['steps']>((n, c) => mergeDistance(n, c.steps), undefined);
    const propagated = choices.some(c => c.propagated);
    choices = choices.map(c => candidate(c.id, propagated ? { ...c, propagated } : c, low, high, steps));
  }
  return { choices: choices.sort(compare), proved: choices.filter(c => c.exact).length, equivalent };
}

export function combineRatings(ids: number[], proof: Proof | undefined, estimates: Estimates, elapsedMs: number, distances = true): RatingAnalysis {
  const { values, units, weakUnits } = estimates;
  const choices = ids.map((id): RatingCandidate => {
    const [verdict, distance] = estimates.proven?.[id] ?? [];
    const [lower, upper, steps] = proof?.bounds[id] ?? [0, 1];
    return candidate(id, values[id] ?? {}, Math.max(lower, verdict ?? 0), Math.min(upper, verdict ?? 1), distances ? mergeDistance(steps, distance) : undefined);
  });
  return { ...summarize(choices, estimates.equivalent), nodes: proof?.nodes ?? 0, features: proof?.features, timedOut: proof?.timedOut,
    searched: proof?.searched, units, weakUnits, elapsedMs };
}

// 始终由原始分析投影。仅看胜负时保留缓存中的步数，但不用于排序或评级。
export function projectAnalysis(analysis: RatingAnalysis, calibrate: boolean, distances: boolean): RatingAnalysis {
  if (!analysis.choices.some(c => (calibrate && c.correction) || (!distances && c.steps))) return analysis;
  const choices = analysis.choices.map(c => {
    const data = calibrate && c.correction ? { ...c, ...c.correction, correction: undefined, rawRates: c.rates } : c;
    return candidate(c.id, data, c.low, c.high, distances ? c.steps : undefined);
  });
  return { ...analysis, choices: choices.sort(compare) };
}

export function proofReached(c: RatingCandidate, goal: ProofGoal) {
  if (!c.exact) return false;
  const d = c.steps;
  if (goal === 'outcome' || typeof d === 'number') return true;
  return !!d && 'draws' in d && (d.complete || goal === 'steps' && d.draws.length >= 2);
}

function tighten(c: RatingCandidate, lower: number, upper: number, d?: Distance) {
  const low = Math.max(c.low, lower), high = Math.min(c.high, upper);
  const steps = mergeDistance(c.steps, d);
  return low === c.low && high === c.high && steps === c.steps ? c : candidate(c.id, c, low, high, steps);
}

// 续算只收紧直接证明。没有新证据时沿用原对象，不触发整条分支重评。
export function refineAnalysis(analysis: RatingAnalysis, proof: Proof): RatingAnalysis {
  const choices = analysis.choices.map(c => {
    const bound = proof.bounds[c.id];
    return bound ? tighten(c, ...bound) : c;
  });
  return choices.every((c, i) => c === analysis.choices[i]) ? analysis : { ...analysis, ...summarize(choices, analysis.equivalent) };
}

export function retainProofs(analysis: RatingAnalysis, previous?: RatingAnalysis): RatingAnalysis {
  if (!previous) return analysis;
  const known = new Map(previous.choices.map(c => [c.id, c]));
  const choices = analysis.choices.map(c => {
    const old = known.get(c.id);
    return old ? tighten(c, old.low, old.high, old.steps) : c;
  });
  return { ...analysis, ...summarize(choices, analysis.equivalent || previous.equivalent) };
}

function bestTempo(choices: RatingCandidate[], best: RatingCandidate): Assessment['tempo'] {
  if (!best.exact || !best.steps || best.score === .5) return;
  const fastest = best.score === 1;
  let different = false;
  for (const c of choices) {
    if (c === best || c.high < best.score!) continue;
    if (!c.exact || !c.steps) return;
    if (typeof best.steps === 'number' && c.steps === best.steps) continue;
    if (fastest ? latest(best.steps) >= earliest(c.steps) : earliest(best.steps) <= latest(c.steps)) return;
    different = true;
  }
  if (different) return fastest ? 'fastest' : 'longest';
}

function band(loss: number): Grade {
  const delta = loss * 100 + 1e-9;
  const [good, inaccuracy, mistake, blunder] = LOSS_LIMITS;
  return loss === 0 ? 'best' : delta < good ? 'excellent' : delta < inaccuracy ? 'good' :
    delta < mistake ? 'inaccuracy' : delta < blunder ? 'mistake' : 'blunder';
}

// 初看和复查只在各自内部比较。要求真正反超初看首选，排除并列与微小波动。
function isBrilliant(choices: RatingCandidate[], move: RatingCandidate, exact: boolean, gap: number) {
  if (!gap || move.weak === undefined || choices.some(c => c.weak === undefined || c.score === undefined)) return false;
  const high = Math.max(...choices.map(c => c.weak!));
  if (high - move.weak + 1e-10 < gap) return false;
  return choices.every(c => {
    if (c === move) return true;
    const favorite = c.weak === high;
    if (favorite && c.impressions && move.impressions) {
      const samples = move.impressions;
      if (c.impressions.filter((v, i) => v - samples[i]! >= gap / 2).length < 3) return false;
    }
    const lead = favorite ? gap : Math.min(.05, gap);
    if (exact) return move.low - c.high + 1e-10 >= lead;
    if (move.exact && c.exact && move.low === c.low) return false;
    return move.estimate !== undefined && c.estimate !== undefined && move.estimate - c.estimate + 1e-10 >= lead &&
      move.first !== undefined && move.second !== undefined && c.first !== undefined && c.second !== undefined &&
      move.first - c.first + 1e-10 >= lead && move.second - c.second + 1e-10 >= lead;
  });
}

// 对手可选的应手已包含在各着上下界里。计算最大损失时要排除本着，不能拿它自己的上界减下界。
export function lossBounds(choices: RatingCandidate[]) {
  let floor = 0, highest = 0, second = 0;
  let leader: RatingCandidate | undefined;
  for (const c of choices) {
    floor = Math.max(floor, c.low);
    if (c.high > highest) {
      second = highest;
      highest = c.high;
      leader = c;
    } else second = Math.max(second, c.high);
  }
  return (c: RatingCandidate) => ({
    low: Math.max(0, floor - c.high),
    high: Math.max(0, (c === leader ? second : highest) - c.low),
  });
}

// 建议排序受到证明约束。估计分差只比较仍可能最优的着法，且只用同轮估计。
function estimateLoss(choices: RatingCandidate[], best: RatingCandidate, tolerance: number) {
  const contenders = choices.filter(c => c.high > 0 && c.high >= best.low);
  const incomplete = contenders.some(c => c.score === undefined);
  const shallow = contenders.some(c => c.estimate === undefined || c.first !== undefined && c.second === undefined);
  const flat = contenders.every(c => c.estimate === best.estimate);
  const conflict = contenders.some(c => (c.estimate ?? 0) > (best.estimate ?? 0));
  const checked = contenders.every(c => c.first !== undefined && c.second !== undefined);
  const first = checked ? Math.max(...contenders.map(c => c.first!)) : 0;
  const second = checked ? Math.max(...contenders.map(c => c.second!)) : 0;

  return (actual: RatingCandidate, upper: number): { reason?: Reason; checks?: Assessment['checks']; loss: number | null } => {
    if (!actual.high) return { reason: 'conflict', loss: null };
    if (incomplete) return { reason: 'incomplete', loss: null };
    if (shallow || best.estimate === undefined || actual.estimate === undefined) return { reason: 'shallow', loss: null };
    if (flat) return { reason: 'flat', loss: null };
    // 唯一可能仍需估计评级的已解结果是和棋。已证和棋彼此等价，不拿模型偏好给它们扣分。
    if (actual.exact && !best.exact) return { reason: 'conflict', loss: null };
    const source = actual.exact ? best : actual;
    const loss = best.estimate - source.estimate!;
    if (conflict || loss > upper || !checked && actual.exact !== best.exact)
      return { reason: 'conflict', loss: null };
    if (!checked) return { loss };
    const checks: [number, number] = [first - source.first!, second - source.second!];
    return Math.abs(checks[0] - checks[1]) > tolerance + 1e-10
      ? { reason: 'unstable', checks, loss: null } : { checks, loss };
  };
}

export function assessMoves(analysis: RatingAnalysis, policy: RatingPolicy): Assessment[] {
  const { choices, proved } = analysis;
  const best = choices[0];
  if (!best) return [];
  if (choices.length === 1) return [{ actual: best, best, grade: 'forced', brilliant: false, exact: true, loss: null }];
  const same = proved === choices.length && choices.every(c => c.low === best.low);
  const preferred = bestTempo(choices, best);
  const bounds = lossBounds(choices);
  let estimate: ReturnType<typeof estimateLoss> | undefined;
  return choices.map((actual): Assessment => {
    const tempo = preferred && actual.score === best.score && (actual === best || typeof best.steps === 'number' && actual.steps === best.steps) ? preferred : undefined;
    const base = { actual, best, tempo };
    if (same || analysis.equivalent) return {
      ...base, grade: 'equal', brilliant: false, exact: true, loss: null, reason: same ? 'equal' : 'symmetric',
    };
    const range = bounds(actual);
    const grade = band(range.low);
    const exact = grade === band(range.high);
    const deepEnough = !actual.impressions || actual.impressions.length === 4 && (exact || analysis.units >= 3 * analysis.weakUnits);
    const brilliant = actual === best && deepEnough && isBrilliant(choices, actual, exact, policy.reversal);
    if (exact) return { ...base, grade, brilliant, exact, loss: range.low === range.high ? range.low : range };

    estimate ??= estimateLoss(choices, best, policy.tolerance);
    const result = estimate(actual, range.high);
    return { ...base, ...result, exact, grade: result.loss === null ? 'unrated' : band(result.loss), brilliant: result.loss === 0 && brilliant };
  });
}

// 只沿当前分支的连续实着反推。对方可以任选应手，两端都要取对方能达到的最大值。
export function propagateProofs(entries: readonly (RatedStep | undefined)[], policy: RatingPolicy) {
  const result = entries.slice();
  for (let i = result.length - 2; i >= 0; i--) {
    const step = result[i], replies = result[i + 1]?.analysis.choices;
    if (!step || typeof step.actual.steps === 'number' || !replies?.length) continue;
    const { actual } = step;
    const low = Math.max(actual.low, 1 - Math.max(...replies.map(c => c.high)));
    const high = Math.min(actual.high, 1 - Math.max(...replies.map(c => c.low)));
    if (low > high) continue;
    const distance = low === high && policy.distances !== false ? replyDistance(replies, 1 - low) : undefined;
    const steps = mergeDistance(actual.steps, distance);
    if (low === actual.low && high === actual.high && steps === actual.steps) continue;
    const updated = candidate(actual.id, actual, low, high, steps);
    updated.propagated = true;
    const revised = step.analysis.choices.map(c => c.id === actual.id ? updated : c);
    const analysis = { ...step.analysis, ...summarize(revised, step.analysis.equivalent) };
    const choices = assessMoves(analysis, policy);
    result[i] = { analysis, choices, ...choices.find(c => c.actual.id === actual.id)! };
  }
  return result;
}

export function assessMove(analysis: RatingAnalysis, id: number, policy: RatingPolicy): Assessment {
  const result = assessMoves(analysis, policy).find(c => c.actual.id === id);
  if (!result) throw Error('实着不在本局面的合法落点中。');
  return result;
}
