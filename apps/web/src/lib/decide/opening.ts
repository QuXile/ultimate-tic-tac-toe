import type { FairnessTally, Grid, ModelPrediction } from '@uttt/core';
import type { AnalysisSnapshot, Sample } from '../ai/fairness';

// 逐手验证达到此样本量后，摘要与热力图统一从模型预测切到实战读数。
export const MIN_OPENING_SAMPLES = 30;

export function openingMargin(result: FairnessTally | ModelPrediction) {
  return 'probabilities' in result ? result.probabilities[0] - result.probabilities[2]
    : (result.wins[0] - result.wins[1]) / result.playouts;
}

export function openingCount(masks: readonly number[] | null) {
  let total = 0;
  for (let mask of masks ?? []) {
    while (mask) { mask &= mask - 1; total++; }
  }
  return total;
}

export function openingResult(point?: Sample) {
  if (!point) return;
  if (point.prediction && point.tally.playouts < MIN_OPENING_SAMPLES) return point.prediction;
  return point.tally.playouts ? point.tally : undefined;
}

export function rankOpenings({ points, groups }: Pick<AnalysisSnapshot, 'points' | 'groups'>) {
  const best: number[] = [], even: number[] = [];
  const shades = new Map<number, number[]>();
  let high = -Infinity, nearest = Infinity;
  for (const cells of groups) {
    const result = openingResult(points[cells[0]!]);
    if (!result) continue;
    // 得分 = (1 + 胜率差) / 2。直接比较胜率差，让等距的正负两侧都能入选。
    const margin = openingMargin(result);
    const gap = Math.abs(margin);
    if (margin > high) { high = margin; best.length = 0; }
    if (gap < nearest) { nearest = gap; even.length = 0; }
    if (margin === high) best.push(...cells);
    if (gap === nearest) even.push(...cells);
    const shade = Math.sign(margin) * Math.round(Math.sqrt(gap) * 44);
    const band = shades.get(shade) ?? [];
    band.push(...cells);
    shades.set(shade, band);
  }
  const order = (a: number, b: number) => a - b;
  return { best: best.sort(order), even: even.sort(order), shades };
}

export function masksForStarts(grid: Grid, starts: readonly number[]) {
  const masks = new Array<number>(grid.boards).fill(0);
  for (const i of starts) masks[Math.floor(i / grid.cells)]! |= 1 << (i % grid.cells);
  return masks;
}

// 范围以先手得分距 50% 的百分点数表示，和棋各计半分。
export function balancedStarts(points: readonly Sample[], percentage: number) {
  const starts: number[] = [];
  if (!(percentage >= 0 && percentage <= 50)) return starts;
  for (let i = 0; i < points.length; i++) {
    const result = openingResult(points[i]);
    if (result && Math.abs(openingMargin(result)) * 50 <= percentage + 1e-10) starts.push(i);
  }
  return starts;
}
