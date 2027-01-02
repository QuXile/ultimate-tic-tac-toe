import type { ModelPrediction } from './types';
import { earliest, latest, mergeDistance, replyDistance, type Distance } from './distance';

export type Probabilities = ModelPrediction['probabilities'];

export const GRADE_NAMES = {
  best: '最佳', good: '好棋', inaccuracy: '不精确',
  mistake: '失误', blunder: '严重失误', forced: '强制', equal: '同结果', unrated: '未定',
} as const;
export type Grade = keyof typeof GRADE_NAMES;
export const LOSS_LIMITS = [5, 10, 20] as const;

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
  /** 同一轮实际共用估算的合法代表。分组只供浏览，不用于合并证明。 */
  representative?: number;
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
  elapsedMs?: number;
  stop?: 'time' | 'short';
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
  /** 初评两路的实际计算时间。并行时不能直接相加。 */
  estimateMs?: number;
  estimateStop?: Estimates['stop'];
  proofMs?: number;
  proofStop?: 'time' | 'share' | 'nodes';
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

export type AiGrade = Exclude<Grade, 'forced' | 'equal' | 'unrated'>;
export interface AiAssessment {
  grade: AiGrade;
  loss: number;
  /** 只按同轮估分挑选。记录编号，不引用带证明的候选。 */
  leader: number;
  checks?: readonly [number, number];
  unstable: boolean;
}

type Reason = 'symmetric' | 'equal' | 'flat' | 'shallow' | 'incomplete';
export interface Assessment {
  actual: RatingCandidate;
  /** 综合排序用于建议。AI 评级与求解结果各自独立。 */
  best?: RatingCandidate;
  ai?: AiAssessment;
  /** AI 未分档的原因独立保留，求解可能同时证明所有落点同结果。 */
  aiReason?: Exclude<Reason, 'equal'>;
  /** 只由证明或规则确定的评价。未证时不把 AI 分差写入损失。 */
  grade: Grade;
  /** 关键着与妙手互斥。二者都是 AI 首选，不改基础分档或求解结论。 */
  critical?: boolean;
  brilliant: boolean;
  /** 初看接近首选，复核后确认有明显 AI 损失。保留失误或严重失误的分档。 */
  trap?: boolean;
  tempo?: 'fastest' | 'longest';
  /** 评级是否成立，与落点胜负、损失精度各自独立。 */
  exact: boolean;
  /** 已证损失。区间不能当成确值参与统计。 */
  loss: number | { low: number; high: number } | null;
  reason?: Reason;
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
  return { ...summarize(choices, estimates.equivalent), nodes: proof?.nodes ?? 0, features: proof?.features,
    proofMs: proof?.elapsedMs, proofStop: proof?.timedOut ? 'time' : undefined,
    estimateMs: estimates.elapsedMs, estimateStop: estimates.stop,
    timedOut: !!proof?.timedOut || estimates.stop === 'time', searched: proof?.searched, units, weakUnits, elapsedMs };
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

// 只用于直接分析表。更换估算方法时立即保留已知界限，不让旧模型的概率参与排序。
export function proofAnalysis(raw: RatingAnalysis): RatingAnalysis {
  const choices = raw.choices.map(c => candidate(c.id, {}, c.low, c.high, c.steps));
  return {
    ...summarize(choices, raw.equivalent), units: 0, weakUnits: 0, nodes: raw.nodes,
    proofMs: raw.proofMs, proofStop: raw.proofStop, features: raw.features, searched: raw.searched,
    elapsedMs: raw.proofMs ?? 0,
  };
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

function aiGrade(loss: number): AiGrade {
  const delta = loss * 100 + 1e-9;
  const [inaccuracy, mistake, blunder] = LOSS_LIMITS;
  return loss === 0 ? 'best' : delta < inaccuracy ? 'good' :
    delta < mistake ? 'inaccuracy' : delta < blunder ? 'mistake' : 'blunder';
}

// 仅在所有候选都有同轮估分和两次复核时调用。比较同一校准口径的 AI 读数，不按求解排序取第二项。
function leads(move: RatingCandidate, rival: RatingCandidate, gap: number) {
  return move.estimate! - rival.estimate! + 1e-10 >= gap &&
    move.first! - rival.first! + 1e-10 >= gap && move.second! - rival.second! + 1e-10 >= gap;
}

// 已经领先每个对手至少 10 分。妙手还要从明显落后反超所有初看首选。
function isBrilliant(choices: RatingCandidate[], move: RatingCandidate, gap: number) {
  if (!gap || move.weak === undefined || choices.some(c => c.weak === undefined)) return false;
  const high = Math.max(...choices.map(c => c.weak!));
  if (high - move.weak + 1e-10 < gap) return false;
  return choices.every(c => {
    if (c.weak !== high) return true;
    if (c.impressions || move.impressions) {
      if (c.impressions?.length !== 4 || move.impressions?.length !== 4) return false;
      const samples = move.impressions;
      if (c.impressions.filter((v, i) => v - samples[i]! + 1e-10 >= gap / 2).length < 3) return false;
    }
    return leads(move, c, gap);
  });
}

// 初看只比同轮分差。MCTS 还要在四组模拟中至少三次接近当组首选。
function trapTest({ choices, units, weakUnits }: RatingAnalysis, leader: RatingCandidate) {
  if (!units || units < 3 * weakUnits) return;
  const near = LOSS_LIMITS[0] / 100 + 1e-10;
  const peaks = weakUnits ? [0, 0, 0, 0] : undefined;
  let high = 0;
  for (const c of choices) {
    if (c.weak === undefined) return;
    high = Math.max(high, c.weak);
    if (!peaks) continue;
    if (c.impressions?.length !== 4) return;
    for (let i = 0; i < 4; i++) peaks[i] = Math.max(peaks[i]!, c.impressions[i]!);
  }
  return (move: RatingCandidate) => {
    if (high - move.weak! > near || !leads(leader, move, LOSS_LIMITS[1] / 100)) return false;
    if (!peaks) return true;
    let misses = 0;
    for (let i = 0; i < 4; i++) if (peaks[i]! - move.impressions![i]! > near && ++misses > 1) return false;
    return true;
  };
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

// AI 同分时优先复查稳定的落点，再按编号。候选表、开局预测和估分说明共用此顺序。
function aiOrder(a: RatingCandidate, b: RatingCandidate, unstableA = false, unstableB = false) {
  return (b.estimate ?? -1) - (a.estimate ?? -1) || Number(unstableA) - Number(unstableB) || a.id - b.id;
}

export function byEstimate(a: Assessment, b: Assessment) {
  return aiOrder(a.actual, b.actual, a.ai?.unstable, b.ai?.unstable);
}

// AI 自己比较全部合法着法，不能把证明或初看分拿来补齐缺失的估算。
function compareEstimates(analysis: RatingAnalysis, tolerance: number) {
  const { choices } = analysis;
  if (choices.some(c => c.estimate === undefined))
    return choices.some(c => c.estimate === undefined && c.weak === undefined) ? 'incomplete' : 'shallow';
  if (choices.every(c => c.estimate === choices[0]!.estimate)) return 'flat';
  const checked = choices.every(c => c.first !== undefined && c.second !== undefined);
  const first = checked ? Math.max(...choices.map(c => c.first!)) : 0;
  const second = checked ? Math.max(...choices.map(c => c.second!)) : 0;
  const unstable = (c: RatingCandidate) => checked &&
    Math.abs((first - c.first!) - (second - c.second!)) > tolerance + 1e-10;
  const leader = choices.reduce((a, b) => aiOrder(a, b, unstable(a), unstable(b)) <= 0 ? a : b);
  const assess = (actual: RatingCandidate): AiAssessment => {
    const loss = leader.estimate! - actual.estimate!;
    const checks: AiAssessment['checks'] = checked ? [first - actual.first!, second - actual.second!] : undefined;
    // 复核分歧只提示波动并优先复查，不清除同一轮已经完成的估分。
    return { leader: leader.id, grade: aiGrade(loss), loss, checks, unstable: unstable(actual) };
  };
  return { assess, testTrap: checked && !unstable(leader) ? trapTest(analysis, leader) : undefined };
}

export function assessMoves(analysis: RatingAnalysis, policy: RatingPolicy): Assessment[] {
  const { choices, proved } = analysis;
  const best = choices[0];
  if (!best) return [];
  if (choices.length === 1) return [{ actual: best, best, grade: 'forced', brilliant: false, exact: true, loss: null }];
  const same = proved === choices.length && choices.every(c => c.low === best.low);
  const preferred = bestTempo(choices, best);
  const bounds = lossBounds(choices);
  const compareAI = analysis.equivalent ? 'symmetric' : compareEstimates(analysis, policy.tolerance);
  const aiReason: Assessment['aiReason'] = typeof compareAI === 'string' ? compareAI : undefined;
  const { assess, testTrap } = typeof compareAI === 'string' ? {} : compareAI;
  return choices.map((actual): Assessment => {
    const tempo = preferred && actual.score === best.score && (actual === best || typeof best.steps === 'number' && actual.steps === best.steps) ? preferred : undefined;
    const ai = assess?.(actual);
    // 仅对唯一选出的首选扫描一遍对手。全是一手终局时两次读数是同一个结果，不算复核。
    const decisive = analysis.units > 0 && ai?.leader === actual.id && !!ai.checks && !ai.unstable &&
      choices.every(c => c === actual || leads(actual, c, .10));
    const deepEnough = !actual.impressions || analysis.units >= 3 * analysis.weakUnits;
    const brilliant = decisive && deepEnough && isBrilliant(choices, actual, policy.reversal);
    const trap = (ai?.grade === 'mistake' || ai?.grade === 'blunder') && !ai.unstable && !!testTrap?.(actual);
    const base = { actual, best, ai, aiReason, tempo, brilliant, critical: decisive && !brilliant, trap };
    if (same || analysis.equivalent) return {
      ...base, grade: 'equal', exact: true, loss: null, reason: same ? 'equal' : 'symmetric',
    };
    const range = bounds(actual);
    // 理论损失只可能是 0、半分或一分，独立于 AI 分档。确认有损失时仍可能只知道下限。
    if (range.high === 0) return { ...base, grade: 'best', exact: true, loss: 0 };
    if (range.low > 0)
      return { ...base, grade: 'blunder', exact: true, loss: range.low === range.high ? range.low : range };
    return { ...base, exact: false, grade: 'unrated', loss: null, reason: aiReason };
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
