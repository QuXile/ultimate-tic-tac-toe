import {
  afterMove, mergeDistance, optimalDistance, type Assessment, type RatingCandidate, type RatedStep, type Settings, type Probabilities, type Outcome,
  byEstimate, describeMove, drawRateOf, emptyTally, fairnessRates, formatCount, formatElapsed, formatMargin, formatPercent1, percent1, winRateOf,
  type FairnessTally, type ModelPrediction, type Player, type WinRateBudget,
} from '@uttt/core';
import type { AnalysisSnapshot } from '../ai/fairness';
import { tempoMark } from '../match/marks';
import { MIN_OPENING_SAMPLES } from './opening';
import { distanceCode, distanceLabel, distanceNote, readDistance, separateLength, type DistanceView } from './distance';
import { playerName } from '../settings/format';
import { hasSteps } from '../ai/ratingSettings';
import { ctxOf, type Snap } from './snap';

export function percentages(estimate: FairnessTally | ModelPrediction) {
  return {
    p0: percent1(winRateOf(estimate, 0)),
    p1: percent1(winRateOf(estimate, 1)),
    draws: percent1(drawRateOf(estimate)),
  };
}

export function predictionLabel(result: ModelPrediction) {
  if (result.engine === 'puct') return 'PUCT 搜索预测';
  return result.opening ? `按${describeMove(result.opening)}预测` : '直接预测';
}

export function openingScore(result: FairnessTally | ModelPrediction) {
  return winRateOf(result, 0) + drawRateOf(result) / 2;
}

export interface WinRateView {
  ready: boolean;
  p0: number;
  p1: number;
  draws: number;
  proof?: string;
  source: 'estimate' | 'adjusted' | 'proved' | 'bound' | 'end' | 'missing' | 'hidden';
  /** 和棋平分时，两方按百分制展示，draws 不再单列。 */
  split?: boolean;
  /** 局面的确切剩余步数。胜方列用 W，和棋列用 D，长列表留给详情。 */
  ending?: { winner: Player | null; code: string; label: string };
  /** 候选已落下以后仍需的步数，可为界限或不完整的保和集合。 */
  distance?: DistanceView;
  verdict?: string;
  /** 无可显示的胜率时，按先、后手保留已证结果或界限，不给图表填概率。 */
  proofOnly?: readonly [string, string];
  label: string;
  title: string;
}

export function rateUnderline(view: Partial<WinRateView> | null) {
  if (view?.ready && view.proof) return 'rate-alternate';
  return view?.source === 'proved' || view?.source === 'end' ? 'rate-certain' : '';
}

export function ratePct(view: WinRateView, player: Player): number | null {
  return view.ready ? (player === 0 ? view.p0 : view.p1) : null;
}

function read([x, draw, o]: Probabilities) {
  return { p0: percent1(x), draws: percent1(draw), p1: percent1(o) };
}

// 折算和棋后，按落子方的已证得分范围修正。单列和棋时保留原始概率。
function displayed(rates: Probabilities, split: boolean, player: Player, low = 0, high = 1) {
  if (!split) return { ...read(rates), adjusted: false };
  const score = rates[player * 2]! + rates[1] / 2;
  const bounded = Math.max(low, Math.min(high, score));
  const adjusted = Math.abs(bounded - score) > 1e-10;
  // 未修正时始终从先手原始分量舍入，避免反向相减使边界值相差 0.1 个百分点。
  const firstScore = adjusted ? (player === 0 ? bounded : 1 - bounded) : rates[0] + rates[1] / 2;
  const first = Math.round(firstScore * 1000);
  return { p0: first / 10, p1: (1000 - first) / 10, draws: 0, adjusted };
}

export function probabilityText(rates: Probabilities) {
  const { p0, draws, p1 } = read(rates);
  return `先手胜 ${p0.toFixed(1)}% · 和 ${draws.toFixed(1)}% · 后手胜 ${p1.toFixed(1)}%`;
}

function certain(score: number, player: Player): Probabilities {
  if (score === .5) return [0, 1, 0];
  const winner = score === 1 ? player : 1 - player;
  return winner === 0 ? [1, 0, 0] : [0, 0, 1];
}

function empty(label: string, hidden = true): WinRateView {
  return { ready: false, p0: 0, p1: 0, draws: 0, source: hidden ? 'hidden' : 'missing', label, title: label };
}

export function candidateRate(c: RatingCandidate | undefined, player: Player, settings: Settings, opening?: string): WinRateView {
  if (settings['rates'] === false) return empty('胜率已关闭');
  if (!c) return empty('尚未分析', false);
  const distances = hasSteps(settings);
  const split = settings['splitDraw'] !== false;
  const precise = settings['exactRates'] !== false;
  const proof = c.exact && c.low === c.high ? certain(c.low, player) : undefined;
  // 搜索开始时的基准只用于识别妙手，不能显示为最新估算。
  const ai = c.estimate === undefined && c.weak !== undefined ? undefined : c.rates;
  const verdict = proof ? proof[1] ? '必和' : proof[0] ? '先手必胜' : '后手必胜'
    : c.low === .5 || c.high === .5 ? (player ? '后手' : '先手') + (c.low === .5 ? '至少和' : '至多和') : undefined;
  const bound = !proof && verdict
    ? (c.propagated ? '反推已证' : '已证') + (opening === undefined ? ' · 此着' : opening ? ' · 开局' : ' · ') + verdict : '';
  if (!ai && bound) {
    const firstSafe = (c.low === .5) === (player === 0);
    return { ...empty(bound), source: 'bound', verdict, proofOnly: firstSafe ? ['至少和', '至多和'] : ['至多和', '至少和'] };
  }
  const remaining = proof && distances ? readDistance(c.steps, opening === undefined ? 1 : 0) : undefined;
  const distance = distanceLabel(remaining);
  const winner: Player | null = !proof || proof[1] ? null : proof[0] ? 0 : 1;
  const code = distanceCode(winner === null ? .5 : 1, remaining);
  // 仍有上下界时，保留胜率数字和详细说明。不能把区间标成唯一剩余步数。
  const ending = code && distance && code.length <= 6 && remaining?.kind !== 'range'
    ? { winner, code, label: distance } : undefined;
  const proven = proof && (c.propagated ? '反推已证' : '已证') + ' · ' + verdict +
    (code ? ' ' + code : '') + (distance && (!code || remaining?.kind !== 'exact')
      ? ' · ' + (separateLength(remaining) ? distance : '还需 ' + distance) : '');
  const label = c.rawRates ? 'AI 估计（已校准）' : 'AI 估计';
  const prediction = ai && [opening, label + ' · ' + probabilityText(ai)].filter(Boolean).join('\n');
  const evidence = [proven || bound, distanceNote(remaining)].filter(Boolean).join('\n');
  if (precise && proof && proven) {
    const { p0, p1, draws } = displayed(proof, split, player);
    return { ready: true, source: 'proved', label: proven, title: [evidence, prediction].filter(Boolean).join('\n'),
      p0, p1, draws, split, ending, verdict, distance: remaining };
  }
  if (!ai) {
    if (!proof || !proven) return empty('未完成一轮估算', false);
    return { ...empty(proven), source: 'proved', title: evidence, verdict, distance: remaining,
      proofOnly: proof[1] ? ['必和', '必和'] : proof[0] ? ['必胜', '必负'] : ['必负', '必胜'] };
  }
  const { p0, p1, draws, adjusted } = displayed(ai, split, player, precise ? c.low : 0, precise ? c.high : 1);
  const summary = adjusted ? '按已证界限修正' : label;
  const title = [split && (adjusted ? summary + ' · ' : '') + '和棋平分 · 先手 ' + p0.toFixed(1) + '% · 后手 ' + p1.toFixed(1) + '%',
    prediction, evidence].filter(Boolean).join('\n');
  return { ready: true, source: adjusted ? 'adjusted' : 'estimate', proof: proven || bound || undefined,
    label: summary, title, p0, p1, draws, split, verdict, distance: remaining };
}

export function recommendation(choices?: readonly Assessment[]) {
  const first = choices?.[0];
  if (!first) return;
  const proved = choices?.find(c => c.tempo) ?? choices?.find(c => c.grade === 'best');
  if (proved) return proved;
  if (first.reason === 'incomplete') return;
  if (!first.ai?.unstable) return first;
  // 仅在受证明约束的排序完全并列时，优先复核更稳定的同分候选。
  return choices?.find(c => c.ai && !c.ai.unstable && ties(c, first)) ?? first;
}

// 仅允许建议的房间只公开灯泡位置。即使刚撤回评估权限，已缓存的估分、证明和并列数量也不能交给棋盘。
export function hintReading(choices: readonly Assessment[] | undefined, evaluations: boolean) {
  const pick = recommendation(choices);
  const hint = { ready: !!choices, id: pick?.actual.id };
  return evaluations ? { ...hint, pick, choices } : { ...hint, pick: undefined, choices: undefined };
}

function ties(a: Assessment, b: Assessment) {
  return a.actual.score === b.actual.score && a.actual.low === b.actual.low && a.actual.high === b.actual.high &&
    a.actual.estimate === b.actual.estimate;
}

// 确切并列、同轮估分相同、最快胜或最长抵抗各自比较。暂选只指当前推荐的那一着。
export function sharesPick(choice: Assessment, pick?: Assessment) {
  if (!pick) return false;
  if (pick.tempo) return choice.tempo === pick.tempo;
  if (pick.grade === 'best' || pick.grade === 'equal')
    return choice.grade === pick.grade && choice.exact === pick.exact;
  return choice.actual.id === pick.actual.id || !!pick.ai && !!choice.ai && !choice.ai.unstable && ties(choice, pick);
}

export function pickLabel(pick: Assessment, settings?: Settings) {
  if (tempoMark(pick, settings))
    return pick.tempo === 'fastest' ? '最快胜' : '最长抵抗';
  if (pick.grade === 'forced') return '唯一合法着';
  if (pick.grade === 'equal') return pick.reason === 'symmetric' ? '对称等价' : '同结果';
  return pick.exact ? '最佳' : pick.ai && !pick.ai.unstable ? '推荐' : '暂选';
}

// 当前局面的 AI 估分取本轮首选，证明则覆盖所有候选。单一胜着就能证胜，证负必须排除所有应手。
function aggregate(choices: readonly Assessment[]) {
  const best = choices.reduce((a, b) => byEstimate(a, b) <= 0 ? a : b).actual;
  const moves = choices.map(row => row.actual);
  const low = Math.max(...moves.map(c => c.low));
  const high = Math.max(...moves.map(c => c.high));
  const steps = low === high ? optimalDistance(moves, low) : undefined;
  const propagated = low > 0 && !moves.some(c => c.low === low && !c.propagated) ||
    high < 1 && moves.some(c => c.propagated) ||
    steps !== undefined && moves.some(c => c.propagated && c.high >= low);
  return { ...best, low, high, exact: low === high, steps, propagated };
}

export function positionRate(choices: readonly Assessment[], player: Player, settings: Settings): WinRateView {
  return candidateRate(choices.length ? aggregate(choices) : undefined, player, settings, '');
}

// 同一个局面既是上一步的实着之后，也是下一步的全部候选之前。只合并可见的直接读数，不写回评级。
function playedRate(previous: RatingCandidate | undefined, player: Player, replies: readonly Assessment[] | undefined, settings: Settings) {
  if (!replies?.length) return candidateRate(previous, player, settings);
  if (!previous) return positionRate(replies, player === 0 ? 1 : 0, settings);
  const next = aggregate(replies);
  const low = Math.max(previous.low, 1 - next.high);
  const high = Math.min(previous.high, 1 - next.low);
  if (low > high) return candidateRate(previous, player, settings);
  const steps = mergeDistance(previous.steps, afterMove(next.steps));
  const amended = low > previous.low || high < previous.high || steps !== previous.steps;
  const fallback = !previous.rates || previous.estimate === undefined && previous.weak !== undefined;
  const base = fallback ? next : previous;
  return candidateRate({ ...base, low, high, exact: low === high, steps,
    propagated: previous.propagated || amended && next.propagated }, player, settings);
}

export function rateSeries(snap: Snap, moves: readonly (RatingCandidate | undefined)[], opening: readonly Assessment[] | undefined,
    outcome: Outcome | null, settings: Settings, through = Infinity, entries?: readonly (RatedStep | undefined)[]): WinRateView[] {
  if (settings['rates'] === false) return [];
  const ctx = ctxOf(snap);
  return Array.from({ length: ctx.path.length + 1 }, (_, step) => {
    if (snap.run === 'idle') return empty('开局后显示');
    if (step > through) return empty('联机实战只显示回看位置及之前的胜率');
    if (step === ctx.path.length && outcome && outcome.kind !== 'aborted') {
      const rates = certain(outcome.kind === 'draw' ? .5 : 1, outcome.kind === 'win' ? outcome.winner : 0);
      const verdict = rates[1] ? '和棋' : rates[0] ? '先手胜' : '后手胜';
      const label = '终局 · ' + verdict;
      const split = settings['splitDraw'] !== false;
      const { p0, p1, draws } = displayed(rates, split, 0);
      return { ready: true, source: 'end', split, p0, p1, draws, label, title: label, verdict };
    }
    if (step) return playedRate(moves[step - 1], ctx.path[step - 1]!.option.player, step < through ? entries?.[step]?.choices : undefined, settings);
    if (!opening?.length) return empty('尚未分析', false);
    // 房间可单独开放胜率。开局读数不能在悬浮提示中透露推荐落点。
    return candidateRate(aggregate(opening), 0, settings, '开局预测');
  });
}

/** 同一分支只有光标变化时，各手的胜率、悬浮说明和隐藏状态不变。 */
export function branchRates() {
  let cached: WinRateView[] = [];
  let previous: readonly unknown[] = [];
  return (...args: Parameters<typeof rateSeries>) => {
    const [snap, moves, opening, outcome, settings, through, entries] = args;
    const { path, trial, forkAt } = ctxOf(snap);
    const key = [path, trial, forkAt, snap.run === 'idle', moves, opening, through,
      outcome?.kind, outcome?.kind === 'win' && outcome.winner,
      entries, settings['rates'], settings['exactRates'], settings['splitDraw'], hasSteps(settings)];
    if (key.some((value, i) => value !== previous[i])) {
      cached = rateSeries(...args);
      previous = key;
    }
    return cached;
  };
}

export function precision(n: number, halfWidth: number) {
  if (n < MIN_OPENING_SAMPLES) return '样本较少，结果可能大幅变化';
  return '近似 95% 抽样误差 ' + formatMargin(halfWidth);
}

function comparison({ wins, playouts }: FairnessTally) {
  const difference = wins[0] - wins[1];
  if (playouts < MIN_OPENING_SAMPLES) return { text: '样本较少，暂不比较双方。' };
  if (!difference) return { text: '双方胜率持平。' };
  const gap = percent1(Math.abs(difference) / playouts);
  if (gap === 0) return { text: '双方胜率相差不到 0.1 个百分点。' };
  const leader: Player = difference > 0 ? 0 : 1;
  return { leader, text: `方胜率高 ${gap.toFixed(1)} 个百分点。` };
}

export function fairnessViewOf(snapshot: AnalysisSnapshot, budget?: WinRateBudget) {
  const { state, elapsedMs } = snapshot;
  const point = snapshot.points[0];
  const tally = point?.tally ?? emptyTally();
  const { playouts: n, wins, draws, plies, elapsedMs: busyMs } = tally;
  const verify = budget?.neural?.mode === 'verify';
  const duel = verify || !!budget?.movePlayouts;
  const statusText = state === 'failed' ? '公平性评估失败。'
    : budget?.neural && !point?.prediction ? '正在预测开局…'
    : n ? '' : duel ? '正在进行前两局…' : '正在模拟开局…';
  if (!n) return { statusText, reading: null, rows: [] };

  const rates = fairnessRates(tally);
  const countsText = (duel ? `已对弈 ${formatCount(n)} 局` : `已模拟 ${formatCount(n)} 次`)
    + ` · 共 ${formatCount(plies)} 步`;
  const precisionText = `用时 ${formatElapsed(elapsedMs)} · ${precision(n, rates.halfWidth!)}`;
  function row(player: Player | null, rate: number, count: number) {
    const label = player === null ? '和棋' : playerName(player);
    const text = formatPercent1(rate);
    const pillTip = [
      `${verify ? '神经网络' : 'MCTS'} ${duel ? '逐手对弈' : '快速模拟'} · ${countsText}`,
      `${label}${player === null ? '' : '胜'} ${text}（${formatCount(count)}/${formatCount(n)}）`,
      precision(n, rates.errors[player ?? 2]),
      `用时 ${formatElapsed(elapsedMs)} · 累计计算 ${formatElapsed(busyMs)}`,
    ].join('\n');
    return { count: formatCount(count), pillTip };
  }
  return {
    statusText, countsText, precisionText, reading: percentages(tally), comparison: comparison(tally),
    rows: [
      row(0, rates.p0, wins[0]),
      row(null, rates.draw, draws),
      row(1, rates.p1, wins[1]),
    ],
  };
}
