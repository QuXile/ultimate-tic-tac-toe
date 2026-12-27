import {
  describeMove, drawRateOf, emptyTally, fairnessRates, formatCount, formatElapsed, formatMargin, formatPercent1, percent1, winRateOf,
  type FairnessTally, type ModelPrediction, type Player, type WinRateBudget, type WinRateEstimate,
} from '@uttt/core';
import { calibrateMcts, type Calibration } from '../ai/calibration';
import type { AnalysisSnapshot } from '../ai/fairness';
import { playerName } from '../settings/format';
import { ctxOf, hollowAt, type Ctx, type Snap, type WinRateHidden } from './snap';

export function rateHiddenAt(ctx: Ctx, level: number): WinRateHidden {
  const hidden = ctx.snap.ratesHidden;
  return hidden === 'trial' && !hollowAt(ctx, level) ? null : hidden;
}

const unavailable = {
  idle: '对局未开始，不显示胜率。',
  trial: '推演胜率已隐藏，可在「评估 → 局面胜率」中开启。',
};

export function percentages(estimate: FairnessTally | ModelPrediction) {
  return {
    p0: percent1(winRateOf(estimate, 0)),
    p1: percent1(winRateOf(estimate, 1)),
    draws: percent1(drawRateOf(estimate)),
  };
}

export type WinRateView = ReturnType<typeof rateViewOf>;

export function ratePending(estimate?: WinRateEstimate): boolean {
  return !estimate || 'targetGames' in estimate && estimate.playouts < (estimate.targetGames ?? 0);
}

export function predictionLabel(result: ModelPrediction) {
  if (result.engine === 'puct') return 'PUCT 搜索预测';
  return result.opening ? `按${describeMove(result.opening)}预测` : '直接预测';
}

export function openingScore(result: FairnessTally | ModelPrediction) {
  return winRateOf(result, 0) + drawRateOf(result) / 2;
}

export function ratePct(view: WinRateView, player: Player): number | null {
  return view.ready ? (player === 0 ? view.p0 : view.p1) : null;
}

export function winRateView(snap: Snap, step = snap.archive.cursor) {
  return rateViewOf(snap.rates[step], rateHiddenAt(ctxOf(snap), step - 1), snap.rateWall[step], step, snap.calibration);
}

function positionRates(estimate: WinRateEstimate, step: number, calibration: Calibration) {
  const corrected = calibrateMcts(estimate, step, calibration);
  if (corrected) {
    const [x, draw, o] = corrected;
    return { p0: percent1(x), p1: percent1(o), draws: percent1(draw), calibrated: true };
  }
  return { ...percentages(estimate), calibrated: false };
}

export function rateViewOf(estimate: WinRateEstimate | undefined, hidden: WinRateHidden, wallMs?: number, step = 0, calibration: Calibration = false) {
  if (hidden || !estimate) {
    const title = hidden ? unavailable[hidden] : '等待评估这一步。';
    return { ready: false, pending: !hidden, p0: 0, p1: 0, draws: 0, title };
  }
  const rates = positionRates(estimate, step, calibration);
  if (estimate.decided) {
    const result = estimate.draws ? '和棋' : `${playerName(rates.p0 > rates.p1 ? 0 : 1)}胜`;
    return { ready: true, pending: false, ...rates, title: `${result}。对局已结束，无需模拟。` };
  }
  const spent = wallMs ?? estimate.elapsedMs;
  const duration = formatElapsed(spent);
  const prediction = () => `先手胜 ${rates.p0.toFixed(1)}% · 后手胜 ${rates.p1.toFixed(1)}% · 和棋 ${rates.draws.toFixed(1)}%`;
  if ('probabilities' in estimate) {
    const title = [
      `${predictionLabel(estimate)} · ${estimate.model}`,
      prediction(),
      `访问 ${formatCount(estimate.visits)} 次 · 用时 ${duration}`,
      estimate.proven ? '搜索已推得确定结果。' : '模型预测不计作对弈样本。',
    ].join('\n');
    return { ready: true, pending: false, ...rates, title };
  }
  const { playouts: n, wins, draws } = estimate;
  const duel = estimate.engine === 'duel' || estimate.engine === 'verify';
  const perMove = estimate.neural ? `每步访问 ${estimate.neural.visits} 次` : `每步最多模拟 ${formatCount(estimate.movePlayouts ?? 0)} 次`;
  const skipped = calibration && estimate.engine === 'mcts' && !rates.calibrated;
  const result = (label: string, count: number) => rates.calibrated
    ? `${label} ${formatCount(count)} 次`
    : `${label} ${formatPercent1(count / n)}（${formatCount(count)}）`;
  const title = [
    duel ? `${estimate.neural?.model ?? 'MCTS'} 逐手对弈 ${n} 局 · 目标 ${estimate.targetGames ?? n} 局 · ${perMove}`
      : `MCTS 快速模拟 ${formatCount(n)} 次${estimate.truncated ? '（已到时限）' : ''}`,
    ...(rates.calibrated ? [`已校准 · ${prediction()}`, '抽样误差仅反映下列原始模拟的波动。'] : []),
    ...(skipped ? [calibration === 'scoring' && step < 7 ? '宫内连线从第 7 手起校准，当前显示原始比例。'
      : '实际模拟次数超出校准范围，显示原始比例。'] : []),
    [result('先手胜', wins[0]), result('后手胜', wins[1]), result('和棋', draws)].join(' · '),
    `${precision(n, fairnessRates(estimate).halfWidth!)} · 用时 ${duration}`,
    duel ? '两局一组，第二局换边。结果取决于模拟棋力。' : '模拟共享搜索树，实际误差可能更大。',
  ].join('\n');
  return { ready: true, pending: ratePending(estimate), ...rates, title };
}

export function rateSeries(snap: Snap) {
  const ctx = ctxOf(snap);
  return Array.from({ length: ctx.branchLength + 1 }, (_, step) => {
    const hidden = rateHiddenAt(ctx, step - 1);
    const estimate = hidden ? undefined : snap.rates[step];
    const rates = estimate ? positionRates(estimate, step, snap.calibration)
      : { p0: null, p1: null, draws: null, calibrated: false };
    return { hidden, pending: !hidden && ratePending(estimate), title: hidden ? unavailable[hidden] : '', ...rates };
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
