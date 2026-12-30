import { DOT_LIMIT, formatValue, type ChartBlock, type ChartSeries, type YFormat } from './view';

export const BOX = { w: 720, h: 240 } as const;
export const PAD = { left: 46, right: 46, top: 12, bottom: 26 } as const;
export const PLOT = { w: BOX.w - PAD.left - PAD.right, h: BOX.h - PAD.top - PAD.bottom } as const;

interface ChartTick {
  readonly at: number;
  readonly text: string;
}

export function xOf(step: number, steps: number): number {
  return steps <= 0 ? 0.5 : step / steps;
}

function yOf(value: number, min: number, max: number): number {
  const span = max - min;
  if (!(span > 0)) return 0;
  return Math.min(1, Math.max(0, (value - min) / span));
}

export function boxX(frac: number, width = PLOT.w): number {
  return PAD.left + frac * width;
}

export function boxY(frac: number, height = PLOT.h): number {
  return PAD.top + (1 - frac) * height;
}

export function polylineOf(run: readonly (readonly [number, number])[], width = PLOT.w, height = PLOT.h): string {
  return run.map(([x, y]) => `${boxX(x, width).toFixed(1)},${boxY(y, height).toFixed(1)}`).join(' ');
}

type Point = readonly [number, number];

export function pointAt(series: ChartSeries, block: ChartBlock, step: number): Point | null {
  const value = series.values[step];
  if (value == null) return null;
  const scale = series.axis === 'right' && block.right ? block.right : block;
  return [xOf(step, series.values.length - 1), yOf(value, scale.min, scale.max)];
}

export function seriesGeometry(series: ChartSeries, block: ChartBlock, colorBlind = false) {
  const runs: Point[][] = [];
  const dots: { x: number; y: number; ring: boolean; upper?: number }[] = [];
  const square = colorBlind && series.player === 0;
  const stride = Math.ceil(series.values.length / DOT_LIMIT);
  let run: Point[] | null = null;
  for (let step = 0; step < series.values.length; step++) {
    const point = pointAt(series, block, step);
    if (!point) {
      if (block.breakAtGaps) run = null;
      continue;
    }
    if (!run) {
      run = [];
      runs.push(run);
    }
    run.push(point);
    const proven = block.evidence?.[step];
    const isolated = block.breakAtGaps && series.values[step - 1] == null && series.values[step + 1] == null;
    if (stride <= 1 || isolated || proven || colorBlind && step % stride === 0) {
      const upper = block.lossUpper?.[step];
      dots.push({ x: point[0], y: point[1], ring: proven === false,
        upper: upper === undefined ? undefined : yOf(upper, block.min, block.max) });
    }
  }
  return { runs, dots, square };
}

export function xTicks(steps: number): readonly ChartTick[] {
  const seen = new Set<number>();
  const out: ChartTick[] = [];
  for (const at of [0, steps / 4, steps / 2, (steps * 3) / 4, steps]) {
    const step = Math.round(at);
    if (seen.has(step)) continue;
    seen.add(step);
    out.push({ at: xOf(step, steps), text: String(step) });
  }
  return out;
}

export function yTicks(min: number, max: number, format: YFormat): readonly ChartTick[] {
  const textOf = (value: number): string => formatValue(value, format);
  const unit = format === 'elapsed' ? 100 : format === 'number' ? 1 : 0.1;
  const slackOf = (value: number): number => Math.abs(value - Math.round(value / unit) * unit);

  const span = max - min;
  const raw = [min, min + span / 4, (min + max) / 2, min + (span * 3) / 4, max].map((value) => ({
    at: yOf(value, min, max),
    text: textOf(value),
    slack: slackOf(value),
  }));

  const best = new Map<string, number>();
  raw.forEach((one, index) => {
    const current = best.get(one.text);
    if (current === undefined || one.slack < (raw[current]?.slack ?? Number.POSITIVE_INFINITY)) best.set(one.text, index);
  });

  return raw.map((one, index) => ({ at: one.at, text: best.get(one.text) === index ? one.text : '' }));
}

export function stepAt(frac: number, steps: number): number {
  if (steps <= 0) return 0;
  return Math.min(steps, Math.max(0, Math.round(frac * steps)));
}

export function tipSide(block: ChartBlock, step: number): 'top' | 'bottom' {
  if (block.lossUpper?.[step] !== undefined) return 'bottom';
  return block.series.some(series => (pointAt(series, block, step)?.[1] ?? 0) > 0.5) ? 'bottom' : 'top';
}
