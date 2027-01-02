import type { Distance } from '@uttt/core';

export type DistanceView =
  | { kind: 'exact'; count: number }
  | { kind: 'range'; lower: number; upper: number }
  | { kind: 'draws'; draws: number[]; complete: boolean };

// 候选以本手为第一步。局面读数扣掉已落下的一手，区间未知端的 0 仍保留为未知。
export function readDistance(steps?: Distance, played: 0 | 1 = 0): DistanceView | undefined {
  if (steps === undefined) return;
  if (typeof steps === 'number') return steps > played ? { kind: 'exact', count: steps - played } : undefined;
  if ('draws' in steps) {
    if (!steps.draws.length || steps.draws.some(n => n <= played)) return;
    return { kind: 'draws', complete: steps.complete, draws: played ? steps.draws.map(n => n - played) : steps.draws };
  }
  const lower = Math.max(0, steps.lower - played), upper = Math.max(0, steps.upper - played);
  if (lower > 1 || upper) return { kind: 'range', lower, upper };
}

function intervalText({ lower, upper }: Extract<DistanceView, { kind: 'range' }>, separator: string) {
  if (!upper) return '≥' + lower;
  return (lower > 1 ? lower + separator : '≤') + upper;
}

// 候选按落子方计，局面按胜方计。保和长度列不下时只报种数，不能把缺口当成连续区间。
export function distanceCode(score: number, d?: DistanceView, drawLimit = 9) {
  if (!d) return '';
  const prefix = score === 1 ? 'W' : score === 0 ? 'L' : 'D';
  if (d.kind === 'exact') return prefix + d.count;
  if (d.kind === 'draws') {
    if (score !== .5) return '';
    if (!d.complete) return d.draws.length > 1 ? 'D×n' : '';
    return separateLength(d, drawLimit) ? 'D×' + d.draws.length : 'D' + d.draws.join('/');
  }
  return score === .5 ? '' : prefix + intervalText(d, '~');
}

export function separateLength(d?: DistanceView, drawLimit = 9) {
  // 单一步数始终显示为 D 加步数。默认最多列到 D12/34/56。
  return d?.kind === 'draws' && (!d.complete || d.draws.length > 3 ||
    d.draws.length > 1 && 1 + d.draws.join('/').length > drawLimit);
}

export function distanceLabel(d?: DistanceView) {
  if (!d) return '';
  if (d.kind === 'exact') return d.count + ' 步';
  if (d.kind === 'range') return intervalText(d, '～') + ' 步';
  if (!d.complete) return d.draws.length > 1 ? '步数不一' : '';
  const values = d.draws;
  if (values.length === 1) return values[0] + ' 步';
  const last = values.at(-1)!;
  if (values.length <= 3) return values.slice(0, -1).join('、') + ' 或 ' + last + ' 步';
  return values[0] + '～' + last + ' 步 · ' + values.length + ' 种';
}

export function drawSummary({ draws: lengths, complete }: Extract<DistanceView, { kind: 'draws' }>) {
  const parts: string[] = [];
  for (let i = 0; i < lengths.length; i++) {
    const first = lengths[i]!;
    while (lengths[i + 1] === lengths[i]! + 1) ++i;
    parts.push(first === lengths[i] ? String(first) : first + '～' + lengths[i]);
  }
  return (complete ? '全部保和步数' : '已找到的保和步数') + '为 ' + parts.join('、') + ' 步' +
    (complete ? '。' : '，可能还有其他长度。');
}

export function distanceNote(d?: DistanceView) {
  if (d?.kind === 'draws') return separateLength(d) ? drawSummary(d) : '';
  return d?.kind === 'range' ? '按胜方尽快取胜、负方尽量拖延计算，确切步数尚未确定。' : '';
}
