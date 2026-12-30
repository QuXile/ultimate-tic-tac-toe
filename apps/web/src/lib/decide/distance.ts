import type { Distance } from '@uttt/core';

export function separateLength(d?: Distance) {
  return typeof d === 'object' && 'draws' in d && (!d.complete || d.draws.length > 3);
}

export function distanceLabel(d?: Distance, played = 0, compact = false) {
  if (d === undefined) return '';
  if (typeof d === 'number') return d - played + ' 步';
  if ('draws' in d) {
    if (!d.complete) return d.draws.length > 1 ? '步数不一' : '';
    const values = d.draws.map(n => n - played);
    const last = values.pop()!;
    if (!values.length) return last + ' 步';
    if (values.length < 3) return compact ? [...values, last].join('/') + ' 步' : values.join('、') + ' 或 ' + last + ' 步';
    return compact ? d.draws.length + ' 种步数' : values[0] + '～' + last + ' 步 · ' + d.draws.length + ' 种';
  }
  const lower = d.lower - played;
  if (!d.upper) return lower > 1 ? '≥' + lower + ' 步' : '';
  return (lower > 1 ? lower + '～' : '≤') + (d.upper - played) + ' 步';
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
