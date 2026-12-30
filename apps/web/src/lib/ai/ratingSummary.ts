import { GRADE_NAMES, type Assessment, type Grade, type Player } from '@uttt/core';
import { lossText, points } from '../match/ratingText';

function range(low: number, high: number, estimated: boolean) {
  const text = low === high ? points(low) : Math.floor(low * 1000) / 10 + '～' + Math.ceil(high * 1000) / 10;
  return estimated && !text.startsWith('<') ? '≈' + text : text;
}

export function ratingSummary(entries: readonly (Assessment | undefined)[], rows: readonly { player: Player }[], player: Player, through: number) {
  const groups = new Map<Grade, { count: number; exact: number }>();
  const scored: { low: number; high: number; step: number; exact: boolean }[] = [];
  let analyzed = 0, exact = 0, brilliant = 0, tempo = 0, last = 0;
  let sum = 0, upper = 0, estimated = false;
  for (let i = 0; i < Math.min(through, entries.length); i++) {
    const value = entries[i];
    if (!value || rows[i]?.player !== player) continue;
    last = i + 1;
    analyzed++;
    if (value.brilliant) brilliant++;
    if (value.tempo) tempo++;
    const group = groups.get(value.grade) ?? { count: 0, exact: 0 };
    group.count++;
    if (value.exact) { group.exact++; exact++; }
    groups.set(value.grade, group);
    if (value.loss === null) continue;
    const { low, high } = typeof value.loss === 'number' ? { low: value.loss, high: value.loss } : value.loss;
    scored.push({ low, high, step: last, exact: value.exact });
    sum += low;
    upper += high;
    estimated ||= !value.exact;
  }
  const grades = (Object.keys(GRADE_NAMES) as Grade[]).filter(key => groups.has(key))
    .map(grade => ({ grade, ...groups.get(grade)! }));
  const count = scored.length;
  const average = count ? range(sum / count, upper / count, estimated) : '—';
  let highest = '—', turn = 0;
  if (count) {
    const low = Math.max(...scored.map(v => v.low));
    const high = Math.max(...scored.map(v => v.high));
    const leaders = scored.filter(v => v.low === low && v.high === high);
    const leader = leaders.find(v => v.exact) ?? leaders[0];
    if (leader && low > 0 && scored.every(v => v === leader || v.high <= low)) turn = leader.step;
    if (low < high) highest = leader?.exact ? '≥' + low * 100 : range(low, high, true);
    else {
      const text = lossText(low);
      const known = low === 1 && leader?.exact;
      highest = estimated && !known && !text.startsWith('<') ? '≈' + text : text;
    }
  }
  return { analyzed, exact, brilliant, tempo, count, average, highest, turn, last, grades };
}
