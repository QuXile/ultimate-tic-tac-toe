import {
  type Assessment, type RatingCandidate, type Settings, type Probabilities, type Outcome,
  asBoardId, asCellId, describeMove, drawRateOf, emptyTally, fairnessRates, formatCount, formatElapsed, formatMargin, formatPercent1, percent1, winRateOf,
  type FairnessTally, type ModelPrediction, type Player, type WinRateBudget,
} from '@uttt/core';
import type { AnalysisSnapshot } from '../ai/fairness';
import { distanceLabel, distanceNote, separateLength } from './distance';
import { playerName } from '../settings/format';
import { ctxOf, hollowAt, type Snap } from './snap';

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
  alternateProof?: boolean;
  source: 'estimate' | 'proved' | 'end' | 'missing' | 'hidden';
  label: string;
  title: string;
}

export function rateUnderline(view: Partial<WinRateView> | null) {
  if (view?.alternateProof) return 'rate-alternate';
  return view?.source === 'proved' || view?.source === 'end' ? 'rate-certain' : '';
}

export function ratePct(view: WinRateView, player: Player): number | null {
  return view.ready ? (player === 0 ? view.p0 : view.p1) : null;
}

function read([x, draw, o]: Probabilities) {
  return { p0: percent1(x), draws: percent1(draw), p1: percent1(o) };
}

function describe(rates: Probabilities) {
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

function reading(c: RatingCandidate | undefined, player: Player, preferProof: boolean, opening?: string): WinRateView {
  if (!c) return empty('尚未分析', false);
  const proof = c.exact ? certain(c.low, player) : undefined;
  const useProof = proof && (preferProof || !c.rates);
  const rates = useProof ? proof : c.rates;
  const bound = !proof && (c.low === .5 || c.high === .5)
    ? (c.propagated ? '反推已证' : '已证') + (opening ? ' · 开局' : ' · 此着') + (player ? '后手' : '先手') + (c.low === .5 ? '至少和' : '至多和') : '';
  if (!rates) return empty(bound || '未完成一轮估算', false);
  const played = Number(!opening);
  const distance = distanceLabel(c.steps, played);
  const proven = proof && (c.propagated ? '反推已证' : '已证') + ' · ' +
    (proof[1] ? '必和' : proof[0] ? '先手必胜' : '后手必胜') + (distance ? ' · ' + (separateLength(c.steps) ? distance : '还需 ' + distance) : '');
  const estimate = c.rawRates ? '已校准' : c.first !== undefined && c.second === undefined ? '一次复查' : c.estimate === undefined && c.weak !== undefined ? '仅初看' : 'AI 估计';
  const label = useProof ? proven! : estimate + (proof ? ' · 另有证明' : '');
  const title = [
    opening && '开局首选 · ' + opening, proven, proof && distanceNote(c.steps, played),
    c.rates && estimate + ' · ' + describe(c.rates),
    c.rawRates && '原始模拟 · ' + describe(c.rawRates),
    bound && bound + '，胜率仍为估计。',
  ].filter(Boolean).join('\n');
  return { ready: true, source: useProof ? 'proved' : 'estimate', alternateProof: !!proof && !useProof, label, title, ...read(rates) };
}

export function recommendation(choices?: readonly Assessment[]) {
  const first = choices?.[0];
  return choices?.find(c => c.tempo || c.grade === 'best') ?? (first?.reason === 'incomplete' ? undefined : first);
}

export function rateSeries(snap: Snap, moves: readonly (RatingCandidate | undefined)[], opening: readonly Assessment[] | undefined,
    outcome: Outcome | null, settings: Settings): WinRateView[] {
  const ctx = ctxOf(snap);
  const prefer = !!settings['preferProof'];
  return Array.from({ length: ctx.branchLength + 1 }, (_, step) => {
    if (snap.run === 'idle') return empty('开局后显示');
    if (!settings['trialRates'] && hollowAt(ctx, step - 1)) return empty('推演胜率已隐藏');
    if (step === ctx.branchLength && outcome && outcome.kind !== 'aborted') {
      const rates = certain(outcome.kind === 'draw' ? .5 : 1, outcome.kind === 'win' ? outcome.winner : 0);
      const label = '终局 · ' + (rates[1] ? '和棋' : rates[0] ? '先手胜' : '后手胜');
      return { ready: true, source: 'end', ...read(rates), label, title: label };
    }
    if (step) return reading(moves[step - 1], ctx.path[step - 1]!.player, prefer);
    const best = recommendation(opening)?.actual;
    if (!best || !opening) return empty('尚未分析', false);
    const low = Math.max(...opening.map(c => c.actual.low));
    const high = Math.max(...opening.map(c => c.actual.high));
    const cells = snap.grid.cells;
    const move = describeMove({ board: asBoardId(Math.floor(best.id / cells)), cell: asCellId(best.id % cells) });
    // 开局胜率属于整个局面。最佳着法已证时，胜负和仍可能未知。
    const root = low === best.low && high === best.high ? best : { ...best, low, high, exact: low === high, steps: undefined };
    return reading(root, 0, prefer, move);
  });
}

export function precision(n: number, halfWidth: number) {
  if (n < 30) return '样本较少，结果可能大幅变化';
  return '近似 95% 抽样误差 ' + formatMargin(halfWidth);
}

function comparison({ wins, playouts }: FairnessTally) {
  const difference = wins[0] - wins[1];
  if (playouts < 30) return { text: '样本较少，暂不比较双方。' };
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
