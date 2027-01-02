import type { Assessment, RatedStep, Settings } from '@uttt/core';
import { recordMarks, type StatMark } from '../ai/ratingSummary';
import { aiGrades, aiLabel, blindSpotsEnabled, keySource, resultKinds, resultNames, specialMarks, stepReading } from './marks';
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

// 实着、备注和未分析项只需步号。候选用原始格号区分，不能用随复查变化的排名。
export interface ReviewHit {
  step: number;
  id?: number;
}

export interface ReviewGroup {
  key: ReviewKey;
  title: string;
  section: 'focus' | 'ai' | 'proof' | 'other';
  hits: ReviewHit[];
}

export function reviewGroups(entries: readonly (RatedStep | undefined)[], settings?: Settings,
    notes: readonly number[] = [], all = false): ReviewGroup[] {
  const groups = new Map<ReviewKey, ReviewGroup>();
  function add(section: ReviewGroup['section'], key: ReviewKey, title: string) {
    groups.set(key, { key, title, section, hits: [] });
  }
  add('focus', 'key', all ? '关键着法' : '关键局面');
  add('focus', 'lostWin', '错失胜局');
  add('focus', 'lostDraw', '错失和棋');
  add('focus', 'conflict', blindSpotsEnabled(settings) ? 'AI 盲点' : 'AI 与求解分歧');
  for (const key of [...aiGrades, ...specialMarks]) add('ai', key, aiLabel(key));
  for (const key of resultKinds) add('proof', key, resultNames[key]);
  add('proof', 'fastest', '最快胜');
  add('proof', 'longest', '最长抵抗');
  add('other', 'missing', '未分析');
  add('other', 'note', '有备注');

  function push(key: ReviewKey, hit: ReviewHit) { groups.get(key)!.hits.push(hit); }
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i], step = i + 1;
    if (!e) {
      push('missing', { step });
      continue;
    }
    const only = e.choices.find(row => row.grade === 'best');
    const save = only && uniqueSave(only, e.analysis) ? only : undefined;
    // 实战按局面记一次（包括漏掉的唯一救着和未采用的盲点），全部着法逐格归类。
    const rows = all ? [...e.choices].sort((a, b) => a.actual.id - b.actual.id) : [e];
    for (const row of rows) {
      const hit = row.actual.id === e.actual.id ? { step } : { step, id: row.actual.id };
      const reading = stepReading(row, settings);
      recordMarks(reading, step, key => push(key, hit));
      // 仅有损失下界时不猜测错失了胜还是和。
      const loss = reading.proofLoss;
      if (loss && loss.low === loss.high && loss.low > 0) {
        push(row.actual.low + loss.low === 1 ? 'lostWin' : 'lostDraw', hit);
      }
      if (keySource(row, settings) || save && (!all || row === save)) push('key', hit);
      if (all ? reading.base === 'best' && loss && loss.low > 0 : conflictChoice(e)) push('conflict', hit);
    }
  }
  // 备注来自棋谱，即使评估不可见也可按原步号定位。
  for (const step of notes) push('note', { step });
  return [...groups.values()];
}

export function adjacent(hits: readonly ReviewHit[], current: ReviewHit, backwards = false) {
  const index = hits.findIndex(hit => hit.step === current.step && hit.id === current.id);
  if (index >= 0) return backwards ? hits.at(index - 1) : hits[index + 1] ?? hits[0];
  // 当前手未选中匹配项时，先查找本手的其他候选。
  if (!backwards) return hits.find(hit => hit.step >= current.step) ?? hits[0];
  for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.step <= current.step) return hits[i];
  return hits.at(-1);
}
