import type { ModelPrediction } from './types';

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

export interface RatingOptions {
  method: RatingMethod;
  proofNodes: number;
  share: number;
  stepMs: number;
  totalMs: number;
}

export interface RatingPolicy {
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
  proven?: [score: number, steps?: number | null][];
  units: number;
  weakUnits: number;
}

export interface Proof {
  // 步数含当前落子。null 表示已证保和路线不等长，缺省表示还没算出。
  bounds: ([low: number, high: number, steps?: number | null] | undefined)[];
  nodes: number;
}

export interface RatingCandidate extends Scores {
  id: number;
  low: number;
  high: number;
  score?: number;
  exact: boolean;
  steps?: number | null;
  propagated?: boolean;
}

export interface RatingAnalysis {
  equivalent?: boolean;
  choices: RatingCandidate[];
  proved: number;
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
  exact: boolean;
  loss: number | null;
  reason?: Reason;
  checks?: readonly [number, number];
}

export interface RatedStep extends Assessment {
  analysis: RatingAnalysis;
  choices: Assessment[];
}

function candidate(id: number, data: Scores, low: number, high: number, steps?: number | null): RatingCandidate {
  if (low > high) throw Error('同一局面的终局证明冲突，请重新分析。');
  const exact = low === high;
  const bound = (v?: number) => v === undefined ? undefined : Math.max(low, Math.min(high, v));
  return { id, ...data, low, high, exact, steps, score: exact ? low : bound(data.estimate ?? data.weak), first: bound(data.first), second: bound(data.second) };
}

function timing(c: RatingCandidate) {
  return !c.steps || c.score === .5 ? 0 : c.score === 1 ? 1 / c.steps : c.steps;
}

function compare(a: RatingCandidate, b: RatingCandidate) {
  // 同为零分时，尚未排除保和机会的走法优先于已证必负。
  return (b.score ?? -1) - (a.score ?? -1) || (a.score === 0 ? +a.exact - +b.exact : +b.exact - +a.exact) ||
    timing(b) - timing(a) || a.id - b.id;
}

function mergeDistance(a: RatingCandidate['steps'], b: RatingCandidate['steps']) {
  if (a !== undefined && b !== undefined && a !== b) throw Error('同一局面的终局步数证明冲突。');
  return a === undefined ? b : a;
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

export function combineRatings(ids: number[], proof: Proof | undefined, estimates: Estimates, elapsedMs: number): RatingAnalysis {
  const { values, units, weakUnits } = estimates;
  const choices = ids.map((id): RatingCandidate => {
    const [verdict, distance] = estimates.proven?.[id] ?? [];
    const [lower, upper, steps] = proof?.bounds[id] ?? [0, 1];
    return candidate(id, values[id] ?? {}, Math.max(lower, verdict ?? 0), Math.min(upper, verdict ?? 1), mergeDistance(steps, distance));
  });
  return { ...summarize(choices, estimates.equivalent), nodes: proof?.nodes ?? 0, units, weakUnits, elapsedMs };
}

// 校准改变排序与评分，不改变样本或证明。始终由原始分析投影，切换时不重复校准。
export function calibrateAnalysis(analysis: RatingAnalysis): RatingAnalysis {
  if (!analysis.choices.some(c => c.correction)) return analysis;
  const choices = analysis.choices.map(c => c.correction
    ? candidate(c.id, { ...c, ...c.correction, correction: undefined, rawRates: c.rates }, c.low, c.high, c.steps)
    : c);
  return { ...analysis, choices: choices.sort(compare) };
}

export function retainProofs(analysis: RatingAnalysis, previous?: RatingAnalysis): RatingAnalysis {
  if (!previous) return analysis;
  const known = new Map(previous.choices.map(c => [c.id, c]));
  const choices = analysis.choices.map(c => {
    const old = known.get(c.id);
    if (!old) return c;
    const low = Math.max(c.low, old.low), high = Math.min(c.high, old.high);
    return candidate(c.id, c, low, high, mergeDistance(c.steps, old.steps));
  });
  return { ...analysis, ...summarize(choices, analysis.equivalent) };
}

function bestTempo(choices: RatingCandidate[], best: RatingCandidate): Assessment['tempo'] {
  if (!best.exact || !best.steps || best.score === .5) return;
  let different = false;
  for (const c of choices) {
    if (c.high < best.score!) continue;
    if (!c.exact || !c.steps) return;
    if (c.steps !== best.steps) different = true;
  }
  if (different) return best.score === 1 ? 'fastest' : 'longest';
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
    if (move.score! - c.score! + 1e-10 < lead) return false;
    if (exact) return c.exact;
    return move.first !== undefined && move.second !== undefined && c.first !== undefined && c.second !== undefined &&
      move.first - c.first + 1e-10 >= lead && move.second - c.second + 1e-10 >= lead;
  });
}

export function assessMoves(analysis: RatingAnalysis, policy: RatingPolicy): Assessment[] {
  const { choices, proved } = analysis;
  const best = choices[0];
  if (!best) return [];
  if (choices.length === 1) return [{ actual: best, best, grade: 'forced', brilliant: false, exact: best.exact, loss: null }];
  const full = proved === choices.length;
  const optimal = best.exact && choices.every(c => c.high <= best.score!);
  const preferred = optimal && bestTempo(choices, best);
  const incomplete = choices.some(c => c.score === undefined);
  const shallow = choices.some(c => !c.exact && (c.estimate === undefined || c.first !== undefined && c.second === undefined));
  const tied = best.score === choices.at(-1)!.score;
  const checked = choices.every(c => c.first !== undefined && c.second !== undefined);
  const first = checked ? Math.max(...choices.map(c => c.first!)) : 0;
  const second = checked ? Math.max(...choices.map(c => c.second!)) : 0;

  return choices.map((actual): Assessment => {
    const exact = actual.exact && optimal;
    const tempo = preferred && actual.score === best.score && actual.steps === best.steps ? preferred : undefined;
    let checks: [number, number] | undefined;
    const skip = (reason: Reason): Assessment => ({
      actual, grade: reason === 'equal' || reason === 'symmetric' ? 'equal' : 'unrated', brilliant: false, tempo, exact, reason, checks, loss: null,
    });
    if (!full && analysis.equivalent) return skip('symmetric');
    if (!exact && incomplete) return skip('incomplete');
    if (!exact && shallow) return skip('shallow');
    if ((full || !exact) && tied) return skip(full ? 'equal' : 'flat');
    if (!exact && checked) {
      checks = [first - actual.first!, second - actual.second!];
      if (Math.abs(checks[0] - checks[1]) > policy.tolerance + 1e-10) return skip('unstable');
    }
    const loss = best.score! - actual.score!;
    // 只解出比较双方中的一着时，不能仅靠替换它的分数把实着判成失误。
    const mistake = LOSS_LIMITS[2] / 100;
    if (!exact && actual.exact !== best.exact && loss + 1e-10 >= mistake &&
        best.estimate !== undefined && actual.estimate !== undefined && best.estimate - actual.estimate + 1e-10 < mistake)
      return skip('conflict');
    const deepEnough = !actual.impressions || actual.impressions.length === 4 && (exact || analysis.units >= 3 * analysis.weakUnits);
    const brilliant = actual === best && deepEnough && isBrilliant(choices, actual, exact, policy.reversal);
    return { actual, best, grade: band(loss), brilliant, tempo, exact, loss, checks };
  });
}

// 应手方胜求快、负求慢。可能同样最优的应手尚未解出时，只有一步胜或保和不等长能提前确定。
function replySteps(replies: RatingCandidate[], target: number) {
  let distance = 0, complete = true;
  for (const c of replies) {
    if (c.high < target) continue;
    if (!c.exact || c.steps === undefined) {
      complete = false;
      continue;
    }
    if (c.steps === null || target === .5 && distance && distance !== c.steps) return null;
    if (target === 1 && c.steps === 1) return 2;
    distance = target === 1 && distance ? Math.min(distance, c.steps) : Math.max(distance, c.steps);
  }
  return complete && distance ? distance + 1 : undefined;
}

// 只沿当前分支的连续实着反推。对方可以任选应手，两端都要取对方能达到的最大值。
export function propagateProofs(entries: readonly (RatedStep | undefined)[], policy: RatingPolicy) {
  const result = entries.slice();
  for (let i = result.length - 2; i >= 0; i--) {
    const step = result[i], replies = result[i + 1]?.analysis.choices;
    if (!step || step.actual.steps !== undefined || !replies?.length) continue;
    const { actual } = step;
    const low = Math.max(actual.low, 1 - Math.max(...replies.map(c => c.high)));
    const high = Math.min(actual.high, 1 - Math.max(...replies.map(c => c.low)));
    if (low > high) continue;
    const steps = low === high ? replySteps(replies, 1 - low) : undefined;
    if (low === actual.low && high === actual.high && steps === undefined) continue;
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
