import {
  branchPath, decodeMove, formatCount, formatElapsed, formatPercent1, outcomeAt,
  type AnyRule, type Archive, type Grid, type Option, type Player, type RuleCurve,
} from '@uttt/core';
import { rateSeries, type Snap } from '../decide';
import { predictionLabel } from '../decide/rate';
import { playerName } from '../settings/format';

export const DOT_LIMIT = 24;
export const PAINT = { dotR: 2.6, axisFont: 11, gridWidth: 1 } as const;
export const STROKE = {
  grid: '2 4',
  solid: { dash: null, width: 2 },
  dashed: { dash: '6 4', width: 1.6 },
  draw: { dash: '4 3', width: 2 },
} as const;

export function strokeOf(series: ChartSeries) {
  if (series.axis === 'right') return STROKE.dashed;
  return series.player === null ? STROKE.draw : STROKE.solid;
}

type YFormat = 'percent' | 'number' | 'elapsed';

export function formatValue(value: number | null, format: YFormat): string {
  if (value === null) return '—';
  if (format === 'percent') return formatPercent1(value / 100);
  if (format === 'elapsed') return formatElapsed(value);
  return String(Math.round(value));
}

interface ChartScale {
  readonly min: number;
  readonly max: number;
}

export interface ChartSeries {
  readonly key: string;
  readonly label: string;
  readonly player: Player | null;
  readonly values: readonly (number | null)[];
  readonly axis?: 'left' | 'right';
  readonly short?: string;
  readonly showInLegend?: boolean;
}

export interface ChartBlock extends ChartScale {
  readonly key: 'rate' | 'time' | 'rule';
  readonly title: string;
  readonly series: readonly ChartSeries[];
  readonly yFormat: YFormat;
  readonly right?: ChartScale;
  readonly legendNote: string;
  readonly breakAtGaps: boolean;
  readonly emptyText: string;
  readonly partialText: string;
}

const players = [0, 1] as const;
const lines = new WeakMap<Archive['levels'], ReturnType<typeof buildLine>>();

export function chartView(snap: Snap, rule: AnyRule, winRateOff: boolean) {
  const { archive, grid } = snap;
  let line = lines.get(archive.levels);
  if (!line || line.branch !== archive.branch || line.rule !== rule || line.settings !== archive.config.settings) {
    line = buildLine(rule, archive, grid);
    lines.set(archive.levels, line);
  }
  return {
    steps: line.movers.length - 1, cursor: archive.cursor, movers: line.movers,
    note: '横轴表示步数。双击任意一点，回看这一步落子后的局面。',
    blocks: [rateBlock(snap, winRateOff), ...line.blocks],
  };
}

function buildLine(rule: AnyRule, archive: Archive, grid: Grid) {
  const options = branchPath(archive).map((pick, level) => archive.levels[level]!.options[pick]!);
  const blocks = [timeBlock(options), ruleBlock(rule, archive, grid, options)].filter(b => b !== null);
  const movers = [null, ...options.map(o => o.player)];
  return { branch: archive.branch, rule, settings: archive.config.settings, blocks, movers };
}

function rateBlock(snap: Snap, off: boolean): ChartBlock {
  const points = off ? [] : rateSeries(snap);
  const ready = points.some(p => p.p0 !== null);
  const hidden = points.find(p => p.hidden === 'trial');
  const pending = points.filter(p => p.pending).length;
  const calibrated = points.some(p => p.calibrated);
  const mixed = calibrated && points.some((p, step) => p.p0 !== null && !snap.rates[step]?.decided && !p.calibrated);
  const sample = ready && snap.rates.find((r, step) => r && !r.decided && points[step]?.p0 != null);
  const method = sample && ('probabilities' in sample ? `${predictionLabel(sample)} · ${sample.model}` : sample.neural
    ? `${sample.neural.model} 逐手对弈 · 每步访问 ${sample.neural.visits} 次 · 目标 ${sample.targetGames ?? sample.playouts} 局`
    : sample.movePlayouts ? `MCTS 逐手对弈 · 每步最多 ${formatCount(sample.movePlayouts)} 次 · 目标 ${sample.targetGames ?? sample.playouts} 局`
    : 'MCTS 快速模拟' + (mixed ? ' · 部分局面已校准' : calibrated ? ' · 已校准' : ''));
  return {
    key: 'rate', title: '胜率', min: 0, max: 100, yFormat: 'percent', breakAtGaps: true,
    series: !ready ? [] : [
      { key: 'p0', player: 0, label: playerName(0), values: points.map(p => p.p0) },
      { key: 'p1', player: 1, label: playerName(1), values: points.map(p => p.p1) },
      { key: 'draw', player: null, label: '和棋', values: points.map(p => p.draws) },
    ],
    legendNote: method || '',
    emptyText: off ? '局面评估已关闭。' :
      ready ? '' : points[0]?.title || '正在评估局面。',
    partialText: ready ? [hidden?.title, pending ? `还有 ${pending} 个局面未完成评估。` : ''].filter(Boolean).join('') : '',
  };
}

function timeBlock(options: Option[]): ChartBlock | null {
  if (!options.some(o => o.thinkingMs !== undefined)) return null;
  const times = players.map(player => ({
    key: 'p' + player, player, label: playerName(player),
    values: [null, ...options.map(o => o.player === player ? o.thinkingMs ?? null : null)],
  }));
  const totals = times.map(({ key, player, label, values }): ChartSeries => {
    let sum = 0;
    return {
      key: key + 'total', player, label, axis: 'right', short: '累计', showInLegend: false,
      values: values.map(ms => sum += ms ?? 0),
    };
  });
  return {
    key: 'time', title: '思考时间', series: [...times, ...totals], yFormat: 'elapsed',
    min: 0, max: Math.max(1, ...options.map(o => o.thinkingMs ?? 0)),
    right: { min: 0, max: Math.max(1, ...totals.map(t => t.values.at(-1)!)) },
    legendNote: '实线表示每步用时，虚线表示累计用时。', emptyText: '', partialText: '', breakAtGaps: false,
  };
}

function ruleBlock(rule: AnyRule, archive: Archive, grid: Grid, options: Option[]): ChartBlock | null {
  if (!rule.info) return null;
  type Series = ChartSeries & { values: (number | null)[] };
  const tracks = new Map<string, Series>();
  const left = { min: 0, max: 0 };
  const right = { min: 0, max: 0 };
  let dual = false;
  let centered = false;
  let title: string | undefined;
  function record(step: number, key: string, curve: RuleCurve) {
    const { label, player, axis = 'left', value } = curve;
    let series = tracks.get(key);
    if (!series) {
      series = { key, label, player: player ?? null, axis, values: Array(options.length + 1).fill(null) };
      tracks.set(key, series);
    }
    series.values[step] = value;
    const scale = axis === 'left' ? left : right;
    scale.min = Math.min(scale.min, value);
    scale.max = Math.max(scale.max, value);
    if (axis === 'right') {
      dual = true;
      centered ||= curve.centered === true;
    }
  }

  let state = rule.create(archive.config.settings);
  for (let step = 0; step <= options.length; step++) {
    if (step) state = rule.apply(state, grid, decodeMove(options[step - 1]!.move));
    const result = step === options.length ? outcomeAt(rule, archive, grid, state, step) : null;
    const info = rule.info(state, grid, result);
    if (!info) continue;
    title ??= info.title;
    for (const player of players) {
      record(step, 'p' + player, { label: playerName(player), player, value: info.values[player] });
    }
    info.curves?.forEach((curve, i) => record(step, 'curve' + i, curve));
  }
  if (!tracks.size) return null;
  left.max = Math.max(left.min + 1, left.max);
  right.max = Math.max(right.min + 1, right.max);
  if (centered) {
    right.max = Math.max(-right.min, right.max);
    right.min = -right.max;
  }
  return {
    key: 'rule', title: title ?? '统计', series: [...tracks.values()], yFormat: 'number',
    ...left, ...(dual ? { right } : {}),
    legendNote: dual ? '实线对应左轴，虚线对应右轴。' : '',
    emptyText: '', partialText: '', breakAtGaps: true,
  };
}
