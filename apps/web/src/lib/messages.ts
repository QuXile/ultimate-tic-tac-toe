import type { Player } from '@uttt/core';

export interface Notice {
  kind: 'notice';
  text: string;
  detail?: string;
  branch?: string;
  step?: number;
  player?: Player;
}

export interface Problem {
  kind: 'warning' | 'error';
  text: string;
  detail?: string;
  // 有来源的问题随实际状态解除。数字对应两个座位。
  source?: Player | 'save' | 'interrupted' | 'rating' | 'offline' | 'prefs';
}

export type Alert = Problem & { acknowledged?: boolean; count?: number };
export type LogEntry = { kind: Notice['kind'] | Problem['kind']; text: string; detail?: string;
  time: number; count?: number; resolved?: boolean };

function rank(item: Alert) {
  return item.source === 'save' ? 0 : item.source === 'interrupted' ? 1 : item.kind === 'error' ? 2 : 3;
}

function same(a: Notice | Problem | LogEntry, b: Notice | Problem | LogEntry) {
  return a.kind === b.kind && a.text === b.text && a.detail === b.detail;
}

// 同级按出现顺序，重复报告只更新次数，不抢占其他问题。
export function report(items: readonly Alert[], problem: Problem): Alert[] {
  const match = items.find(item => item.source === undefined && same(item, problem));
  if (match) return items.map(item => item === match ? { ...item, count: (item.count ?? 1) + 1 } : item);
  return [...items, problem].sort((a, b) => rank(a) - rank(b));
}

export function syncAlerts(items: readonly Alert[], live: readonly Problem[]) {
  const resolved: Alert[] = [];
  const next = items.filter(item => {
    if (item.source === undefined || live.some(p => p.source === item.source && same(item, p))) return true;
    resolved.push(item);
    return false;
  });
  for (const problem of live) {
    if (!next.some(item => item.source === problem.source)) next.push(problem);
  }
  const changed = resolved.length || next.length !== items.length;
  return { pending: changed ? next.sort((a, b) => rank(a) - rank(b)) : items, resolved };
}

export function acknowledge(items: readonly Alert[], target: Alert) {
  if (target.source === undefined) return items.filter(item => item !== target);
  return items.map(item => item === target ? { ...item, acknowledged: true } : item);
}

export function record(recent: readonly LogEntry[], item: Notice | Alert): readonly LogEntry[] {
  if (item.kind === 'notice' && item.player !== undefined) return recent;
  const { text, detail, kind } = item;
  const resolved = kind !== 'notice' && item.source !== undefined;
  const previous = recent[0];
  const repeated = previous && previous.resolved === resolved && same(previous, item);
  const count = (kind === 'notice' ? 1 : item.count ?? 1) + (repeated ? previous.count ?? 1 : 0);
  return [{ kind, text, detail, resolved, count, time: Date.now() }, ...recent.slice(repeated ? 1 : 0)].slice(0, 20);
}
