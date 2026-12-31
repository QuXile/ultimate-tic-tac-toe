import type { Assessment, Player, Settings } from '@uttt/core';
import { lossText, points } from '../match/ratingText';
import { aiGrades, aiMark, specialMarks, tempoMark, type AiMark, resultKinds, solved, type Solved } from '../match/marks';

type Sample = { low: number; high: number; step: number };
export type StatMark = AiMark | Solved | NonNullable<Assessment['tempo']>;

// 统计和定位按实着拥有的全部证据分类，不受棋谱单标、双标或可用宽度影响。
export function recordMarks(value: Assessment, step: number, record: (key: StatMark, step: number) => void, settings?: Settings) {
  if (value.ai) {
    record(value.ai.grade, step);
    // 特殊首选仍计入首选，五档合计等于实际计分步数。
    const special = aiMark(value);
    if (special && special !== value.ai.grade) record(special, step);
  }
  const result = solved(value.actual);
  if (result) record(result, step);
  const tempo = tempoMark(value, settings);
  if (tempo) record(tempo, step);
}

function summarize(scored: Sample[]) {
  const count = scored.length;
  if (!count) return { count, average: '—', highest: '—', turn: 0 };
  const sum = scored.reduce((a, v) => a + v.low, 0), upper = scored.reduce((a, v) => a + v.high, 0);
  const average = sum === upper ? points(sum / count)
    : Math.floor(sum * 1000 / count) / 10 + '～' + Math.ceil(upper * 1000 / count) / 10;
  const low = Math.max(...scored.map(v => v.low));
  const high = Math.max(...scored.map(v => v.high));
  const leader = scored.find(v => v.low === low && v.high === high);
  const turn = leader && low > 0 && scored.every(v => v === leader || v.high <= low) ? leader.step : 0;
  return { count, average, highest: low < high ? '≥' + low * 100 : lossText(low), turn };
}

// 同一手可能同时提供两种损失。按各自能计分的步骤统计，不互相补值。
export function ratingSummary(entries: readonly (Assessment | undefined)[], rows: readonly { player: Player }[], player: Player, through: number, settings?: Settings) {
  const marks = new Map<StatMark, { count: number; first: number }>();
  // 计数和首次出现的步号由同一次遍历得到，定位不再按棋谱上当前可见的图标猜测。
  function record(key: StatMark, step: number) {
    const item = marks.get(key);
    if (item) item.count++;
    else marks.set(key, { count: 1, first: step });
  }
  const ai: Sample[] = [], proof: Sample[] = [];
  let analyzed = 0, last = 0;
  for (let i = 0; i < Math.min(through, entries.length); i++) {
    const value = entries[i];
    if (!value || rows[i]?.player !== player) continue;
    last = i + 1;
    analyzed++;
    recordMarks(value, last, record, settings);
    if (value.ai) ai.push({ low: value.ai.loss, high: value.ai.loss, step: last });
    if (value.loss !== null) {
      const { low, high } = typeof value.loss === 'number' ? { low: value.loss, high: value.loss } : value.loss;
      proof.push({ low, high, step: last });
    }
  }
  const counts = (grade: AiMark) => ({ grade, count: marks.get(grade)!.count });
  const grades = aiGrades.filter(key => marks.has(key)).map(counts);
  const special = specialMarks.filter(key => marks.has(key)).map(counts);
  const results = resultKinds.filter(key => marks.has(key)).map(result => ({ result, count: marks.get(result)!.count }));
  const solvedCount = results.reduce((sum, item) => sum + item.count, 0);
  const fastest = marks.get('fastest')?.count ?? 0, longest = marks.get('longest')?.count ?? 0;
  return { analyzed, solvedCount, fastest, longest, last, ai: summarize(ai), proof: summarize(proof), grades, special, results, marks };
}
