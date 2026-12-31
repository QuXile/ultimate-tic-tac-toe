import {
  branchPath, decodeMove, type RatedStep, formatElapsed, formatPercent1, outcomeAt,
  type AnyRule, type Archive, type Grid, type Option, type Player, type RuleCurve, type Settings,
} from '@uttt/core';
import type { Snap } from '../decide';
import type { WinRateView } from '../decide/rate';
import { aiLabel, aiMark, tempoMark, resultNames, solved } from '../match/marks';
import { assessmentLoss, lossText, tempoLabel } from '../match/ratingText';
import { playerName } from '../settings/format';

export const DOT_LIMIT = 24;
export const PAINT = { dotR: 2.6, ringWidth: 1.8, axisFont: 11, gridWidth: 1 } as const;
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

export type YFormat = 'percent' | 'points' | 'number' | 'elapsed';

export function formatValue(value: number | null, format: YFormat): string {
  if (value === null) return '—';
  if (format === 'percent') return formatPercent1(value / 100);
  if (format === 'points') return value.toFixed(1);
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
  readonly key: 'rate' | 'loss' | 'aiLoss' | 'time' | 'rule';
  readonly evidence?: readonly boolean[];
  readonly adjusted?: readonly boolean[];
  readonly split?: boolean;
  readonly endings?: readonly { step: number; player: Player | null; text: string }[];
  readonly lossUpper?: readonly (number | undefined)[];
  readonly labels?: readonly string[];
  readonly title: string;
  readonly series: readonly ChartSeries[];
  readonly yFormat: YFormat;
  readonly right?: ChartScale;
  readonly legendNote: string;
  readonly breakAtGaps: boolean;
  readonly emptyText: string;
  readonly partialText: string;
}

// 图表的浮层和读屏共用相同的读数。损失用已经格式化的区间或分档线，不再报一次下界。
export function chartReading(block: ChartBlock, step: number, mover: Player | null) {
  const title = step ? '第 ' + step + ' 步' : '开局';
  const label = block.labels?.[step];
  const items = block.key === 'loss' || block.key === 'aiLoss' ? [] : block.series.flatMap(line => {
    const value = line.values[step];
    if (value == null) return [];
    const text = [line.short, formatValue(value, block.yFormat)].filter(Boolean).join(' ');
    return [{ key: line.key, player: line.player, name: line.label, text }];
  });
  if (block.split && items.length) {
    const first = block.series[0]!.values[step]!;
    items.push({ key: 'p1', player: 1, name: playerName(1), text: formatValue(100 - first, 'percent') });
  }
  const speech = [title, mover !== null && playerName(mover) + '落子', label,
    ...items.map(item => item.name + ' ' + item.text)].filter(Boolean).join('，');
  return { title, mover, label, items, speech };
}

const players = [0, 1] as const;
const lines = new WeakMap<Archive['levels'], ReturnType<typeof buildLine>>();

export function chartView(snap: Snap, rule: AnyRule, rates: readonly WinRateView[], entries: readonly (RatedStep | undefined)[], settings?: Settings) {
  const { archive, grid } = snap;
  let line = lines.get(archive.levels);
  if (!line || line.branch !== archive.branch || line.rule !== rule || line.settings !== archive.config.settings) {
    line = buildLine(rule, archive, grid);
    lines.set(archive.levels, line);
  }
  return {
    steps: line.movers.length - 1, cursor: archive.cursor, movers: line.movers,
    note: '轻点或用方向键查看读数，双击或按回车跳转。',
    blocks: [...rates.length ? [rateBlock(rates, entries, settings)] : [], ...entries.some(e => e?.ai) ? [lossBlock(entries, line.movers, 'aiLoss', settings)] : [],
      ...entries.some(e => e?.loss != null) ? [lossBlock(entries, line.movers, 'loss', settings)] : [], ...line.blocks],
  };
}

function buildLine(rule: AnyRule, archive: Archive, grid: Grid) {
  const options = branchPath(archive).map((pick, level) => archive.levels[level]!.options[pick]!);
  const blocks = [timeBlock(options), ruleBlock(rule, archive, grid, options)].filter(b => b !== null);
  const movers = [null, ...options.map(o => o.player)];
  return { branch: archive.branch, rule, settings: archive.config.settings, blocks, movers };
}

function rateBlock(points: readonly WinRateView[], entries: readonly (RatedStep | undefined)[], settings?: Settings): ChartBlock {
  const hidden = [...new Set(points.filter(p => p.source === 'hidden').map(p => p.label))].join(' · ');
  const pending = points.filter(p => p.source === 'missing').length;
  const bounded = points.filter(p => p.proofOnly).length;
  const boundNote = bounded ? bounded + ' 个局面仅有求解结果，暂无胜率' : '';
  const ready = points.some(p => p.ready);
  const split = points.some(p => p.split);
  const adjusted = points.map(p => p.source === 'adjusted');
  const endings = points.flatMap(({ ending }, step) => {
    if (!ending || points[step - 1]?.ending?.winner === ending.winner) return [];
    return [{ step, player: ending.winner, text: ending.code }];
  });
  const first: ChartSeries = { key: 'p0', player: 0, label: playerName(0), values: points.map(p => p.ready ? p.p0 : null) };
  return {
    key: 'rate', title: split ? '折算胜率' : '胜率', min: 0, max: 100, yFormat: 'percent', breakAtGaps: true,
    split, adjusted, endings,
    series: !ready ? [] : split ? [first] : [
      first,
      { key: 'p1', player: 1, label: playerName(1), values: points.map(p => p.ready ? p.p1 : null) },
      { key: 'draw', player: null, label: '和棋', values: points.map(p => p.ready ? p.draws : null) },
    ],
    evidence: points.map(p => p.source === 'end' || p.ready && p.source === 'proved'),
    labels: points.map((p, step) => {
      const label = p.ready && p.proof ? p.label + ' · ' + p.proof : p.label;
      // 快慢属于落子方，胜率图上的剩余步数属于落子后的局面。
      const row = entries[step - 1];
      if (!row || p.source === 'hidden' || p.source === 'missing' || !tempoMark(row, settings)) return label;
      return '实着 · ' + tempoLabel(row) + ' · ' + label;
    }),
    legendNote: (split ? '和棋平分，曲线为先手。' : '') + '空心为预测，' +
      (adjusted.includes(true) ? '菱形为界限修正，' : '') + '实心为已证或终局。',
    emptyText: ready ? '' : [hidden, boundNote].filter(Boolean).join(' · ') || '暂无局面分析结果。',
    partialText: ready ? [hidden, boundNote, pending && `还有 ${pending} 个局面未分析`].filter(Boolean).join(' · ') : '',
  };
}

function lossBlock(entries: readonly (RatedStep | undefined)[], movers: readonly (Player | null)[], key: 'aiLoss' | 'loss', settings?: Settings): ChartBlock {
  const ai = key === 'aiLoss';
  const losses = movers.map((_, step) => {
    const entry = entries[step - 1];
    const loss = ai ? entry?.ai?.loss : entry?.loss;
    return loss == null ? null : Math.round((typeof loss === 'number' ? loss : loss.low) * 1000) / 10;
  });
  const lossUpper = ai ? [] : movers.map((_, step) => {
    const loss = entries[step - 1]?.loss;
    return loss && typeof loss === 'object' ? loss.high * 100 : undefined;
  });
  const ready = losses.some(n => n !== null);
  const peak = Math.max(...losses.map((n, step) => lossUpper[step] ?? n ?? 0));
  return {
    key, title: ai ? 'AI 估计损失' : '求解损失', min: 0, max: Math.max(10, Math.ceil(peak / 10) * 10),
    yFormat: 'points', breakAtGaps: true, lossUpper,
    series: ready ? players.map(player => ({
      key: key + player, player, label: playerName(player),
      values: losses.map((loss, step) => movers[step] === player ? loss : null),
    })) : [],
    evidence: movers.map((_, step) => !ai && entries[step - 1]?.loss != null),
    labels: movers.map((_, step) => {
      const row = entries[step - 1];
      if (!row) return '';
      if (ai) return row.ai ? 'AI ' + aiLabel(aiMark(row)) + ' · 损失 ' + lossText(row.ai.loss) + ' 分' : '';
      const result = solved(row.actual);
      return [result && resultNames[result], tempoMark(row, settings) && tempoLabel(row), row.loss === null ? '' : '损失 ' + assessmentLoss(row) + ' 分'].filter(Boolean).join(' · ');
    }),
    legendNote: ai ? '只比较同轮 AI 估分。' : lossUpper.some(n => n !== undefined) ? '竖虚线标出损失上下限。' : '仅计有损失证明的步骤。',
    emptyText: ready ? '' : '暂无可计分的着法。', partialText: '',
  };
}

function timeBlock(options: Option[]): ChartBlock | null {
  if (!options.some(o => o.thinkingMs !== undefined)) return null;
  const times = players.map(player => ({
    key: 'p' + player, player, label: playerName(player),
    values: [null, ...options.map(o => o.player === player ? o.thinkingMs ?? null : null)],
  })).filter(line => line.values.some(ms => ms !== null));
  const totals = times.map(({ key, player, label, values }): ChartSeries => {
    // 首次实际计时前与棋手详情一样留空。已记录的 0ms 是有效读数。
    let sum: number | null = null;
    return {
      key: key + 'total', player, label, axis: 'right', short: '累计', showInLegend: false,
      values: values.map(ms => ms === null ? sum : (sum = (sum ?? 0) + ms)),
    };
  });
  return {
    key: 'time', title: '思考时间', series: [...times, ...totals], yFormat: 'elapsed',
    labels: ['', ...options.map(o => o.thinkingMs === undefined ? '本步未计时' : '')],
    min: 0, max: Math.max(1, ...options.map(o => o.thinkingMs ?? 0)),
    right: { min: 0, max: Math.max(1, ...totals.map(t => t.values.at(-1)!)) },
    legendNote: '实线为每步用时，虚线累计已计时的落子。', emptyText: '', partialText: '', breakAtGaps: false,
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
