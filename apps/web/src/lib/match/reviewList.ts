import type { Assessment, RatedStep, Settings } from '@uttt/core';
import { recordMarks, type StatMark } from '../ai/ratingSummary';
import { aiGrades, aiLabel, keySource, resultKinds, resultNames, specialMarks, stepReading } from './marks';
import { conflictChoice, uniqueSave } from './ratingText';

export type CandidateOrder = 'advice' | 'rate' | 'proof' | 'estimate';

export function candidateRows(all: Assessment[], cells: number, scope: string, order: CandidateOrder, chosen: number, played = chosen, percent?: (id: number) => number | null) {
  const count = new Map<number, number>();
  let list = all;
  if (scope === 'top') {
    // 未证的估分不能排除已证最优或仍有机会改变结果的推荐着。
    list = all.filter((row, i) => row.actual.id === played || row.actual.id === chosen || i === 0 || row.grade === 'best' ||
      row.tempo || (!row.loss && (row.ai?.grade === 'best' || row.ai?.grade === 'good')));
  } else if (scope === 'groups') {
    const groups = new Map<string, Assessment[]>();
    for (const row of all) {
      const c = row.actual;
      // 只折叠本轮确实共用估算且证明信息相同的候选。反推只属于实着。
      const key = JSON.stringify([c.representative ?? c.id, c.estimate, c.rates, c.low, c.high, c.steps, c.propagated, row.tempo]);
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    list = Array.from(groups.values(), group => {
      const row = group.find(r => r.actual.id === chosen) ?? group.find(r => r.actual.id === played) ?? group[0]!;
      count.set(row.actual.id, group.length);
      return row;
    });
  } else if (scope !== 'all') {
    list = all.filter(row => Math.floor(row.actual.id / cells) === Number(scope));
  }
  if (order === 'rate' && percent) {
    // 每个候选只读一次，包含校准、和棋处理和已证界限。相同读数保留原建议顺序。
    const values = new Map(list.map(row => [row, percent(row.actual.id) ?? -1]));
    list = [...list].sort((a, b) => values.get(b)! - values.get(a)!);
  }
  // 同分保留建议顺序，避免把同为 0 分的立即败着排在最长抵抗前面。
  if (order === 'estimate') list = [...list].sort((a, b) => (b.actual.estimate ?? -1) - (a.actual.estimate ?? -1));
  if (order === 'proof') list = [...list].sort((a, b) => b.actual.low - a.actual.low || b.actual.high - a.actual.high);
  return { list, count };
}

export type ReviewKey = StatMark | 'key' | 'lostWin' | 'lostDraw' | 'conflict' | 'missing' | 'note';

export interface ReviewGroup {
  key: ReviewKey;
  title: string;
  section: 'focus' | 'ai' | 'proof' | 'other';
  steps: number[];
}

export function reviewGroups(entries: readonly (RatedStep | undefined)[], settings?: Settings, notes: readonly number[] = []): ReviewGroup[] {
  const groups = new Map<ReviewKey, ReviewGroup>();
  function add(section: ReviewGroup['section'], key: ReviewKey, title: string) {
    groups.set(key, { key, title, section, steps: [] });
  }
  add('focus', 'key', '关键局面');
  add('focus', 'lostWin', '错失胜局');
  add('focus', 'lostDraw', '错失和棋');
  add('focus', 'conflict', 'AI 与求解分歧');
  for (const key of [...aiGrades, ...specialMarks]) add('ai', key, aiLabel(key));
  for (const key of resultKinds) add('proof', key, resultNames[key]);
  add('proof', 'fastest', '最快胜');
  add('proof', 'longest', '最长抵抗');
  add('other', 'missing', '未分析');
  add('other', 'note', '有备注');

  function push(key: ReviewKey, step: number) { groups.get(key)!.steps.push(step); }
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i], step = i + 1;
    if (!e) {
      push('missing', step);
      continue;
    }
    const reading = stepReading(e, settings);
    recordMarks(reading, step, push);
    // 一次确切的损失能还原原本可得的结果。仅有损失下界时不猜测错失了胜还是和。
    const loss = reading.proofLoss;
    if (loss && loss.low === loss.high && loss.low > 0) {
      push(e.actual.low + loss.low === 1 ? 'lostWin' : 'lostDraw', step);
    }
    // 关键局面还包括实战漏掉的唯一胜着或救着，与 AI 的「关键着」分开。
    const only = e.choices.find(row => row.grade === 'best');
    if (keySource(e, settings) || only && uniqueSave(only, e.analysis)) push('key', step);
    if (conflictChoice(e)) push('conflict', step);
  }
  // 备注来自棋谱，即使评估不可见也可按原步号定位。
  for (const step of notes) push('note', step);
  return [...groups.values()];
}

export function adjacent(steps: readonly number[], current: number, backwards = false) {
  if (!backwards) return steps.find(n => n > current) ?? steps[0];
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]! < current) return steps[i];
  return steps.at(-1);
}
