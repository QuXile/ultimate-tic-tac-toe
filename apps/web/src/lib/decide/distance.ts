import type { Distance } from '@uttt/core';

function intervalText(d: Extract<Distance, { lower: number }>, played: number, separator: string) {
  const lower = d.lower - played;
  if (!d.upper) return lower > 1 ? '≥' + lower : '';
  return (lower > 1 ? lower + separator : '≤') + (d.upper - played);
}

// 只用于已证结果。候选按落子方计，局面按胜方计。保和长度逐个列出，不能把缺口当成连续区间。
export function distanceCode(score: number, d?: Distance, played = 0) {
  if (!d) return '';
  const prefix = score === 1 ? 'W' : score === 0 ? 'L' : 'D';
  if (typeof d === 'number') return d > played ? prefix + (d - played) : '';
  if ('draws' in d) {
    if (score !== .5 || separateLength(d) || !d.draws.length || d.draws.some(n => n <= played)) return '';
    return 'D' + d.draws.map(n => n - played).join('/');
  }
  const length = intervalText(d, played, '~');
  return score !== .5 && length ? prefix + length : '';
}

export function separateLength(d?: Distance) {
  // 紧凑列最多容纳 D12/34/56。更长的集合在详情中列全。
  return typeof d === 'object' && 'draws' in d && (!d.complete || d.draws.length > 3 || d.draws.join('/').length > 8);
}

export function distanceLabel(d?: Distance, played = 0, compact = false) {
  if (d === undefined) return '';
  if (typeof d === 'number') return d - played + ' 步';
  if ('draws' in d) {
    if (!d.complete) return d.draws.length > 1 ? '步数不一' : '';
    if (compact && separateLength(d)) return d.draws.length + ' 种步数';
    const values = d.draws.map(n => n - played);
    const last = values.pop()!;
    if (!values.length) return last + ' 步';
    if (values.length < 3) return compact ? [...values, last].join('/') + ' 步' : values.join('、') + ' 或 ' + last + ' 步';
    return values[0] + '～' + last + ' 步 · ' + d.draws.length + ' 种';
  }
  const label = intervalText(d, played, '～');
  return label && label + ' 步';
}

export function drawSummary(d: Extract<Distance, { draws: number[] }>, played = 0) {
  const lengths = d.draws.map(n => n - played);
  const parts: string[] = [];
  for (let i = 0; i < lengths.length; i++) {
    const first = lengths[i]!;
    while (lengths[i + 1] === lengths[i]! + 1) ++i;
    parts.push(first === lengths[i] ? String(first) : first + '～' + lengths[i]);
  }
  return (d.complete ? '全部保和步数' : '已找到的保和步数') + '为 ' + parts.join('、') + ' 步' +
    (d.complete ? '。' : '，可能还有其他长度。');
}

export function distanceNote(d?: Distance, played = 0) {
  if (typeof d !== 'object') return '';
  if ('draws' in d) return separateLength(d) ? drawSummary(d, played) : '';
  return '按胜方尽快取胜、负方尽量拖延计算，确切步数尚未确定。';
}
