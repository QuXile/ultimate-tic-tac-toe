import type { RatingCandidate } from './review';

// 一个数字表示确切步数，区间用于胜负，集合只存已证保和的长度。候选落子算第一手。
export type Distance = number | { lower: number; upper: number } | { draws: number[]; complete: boolean };

export function interval(lower: number, upper: number): Distance | undefined {
  if (upper && lower > upper) throw Error('终局步数上下界矛盾。');
  if (upper === 1 || lower === upper) return upper || undefined;
  if (!upper && lower <= 1) return;
  return { lower, upper };
}

export function drawLengths(draws: number[], complete: boolean): Distance | undefined {
  return !draws.length ? undefined : complete && draws.length === 1 ? draws[0] : { draws, complete };
}

export function earliest(d?: Distance) {
  if (typeof d === 'number') return d;
  return d && 'lower' in d && d.lower ? d.lower : 1;
}

export function latest(d?: Distance) {
  if (typeof d === 'number') return d;
  return d && 'upper' in d && d.upper ? d.upper : Infinity;
}

function unique(values: number[]) {
  return [...new Set(values)].sort((a, b) => a - b);
}

function asDraws(d: Distance) {
  if (typeof d === 'number') return { draws: [d], complete: true };
  if ('draws' in d) return d;
  throw Error('和棋与胜负证明矛盾。');
}

export function mergeDistance(a?: Distance, b?: Distance) {
  if (a === undefined || b === undefined || a === b) return a ?? b;
  if (typeof a !== 'number' && 'draws' in a || typeof b !== 'number' && 'draws' in b) {
    const x = asDraws(a), y = asDraws(b);
    const all = unique([...x.draws, ...y.draws]);
    if (x.complete && all.length !== x.draws.length || y.complete && all.length !== y.draws.length)
      throw Error('保和步数证明矛盾。');
    return all.length === x.draws.length && (!y.complete || x.complete) ? a : drawLengths(all, x.complete || y.complete);
  }
  const lower = Math.max(earliest(a), earliest(b)), upper = Math.min(latest(a), latest(b));
  if (lower === earliest(a) && upper === latest(a)) return a;
  return interval(lower, upper === Infinity ? 0 : upper);
}

export function afterMove(d?: Distance) {
  if (d === undefined) return;
  if (typeof d === 'number') return d + 1;
  if ('draws' in d) return drawLengths(d.draws.map(n => n + 1), d.complete);
  return interval(earliest(d) + 1, d.upper ? d.upper + 1 : 0);
}

// 从行棋方看，胜取最短，负取最长。可能同样最优的未解应手只能提供保守界限。
// 直接读取当前局面时不再把上一手算进步数，反推时才加回。
function combined(replies: readonly RatingCandidate[], target: number, previous: 0 | 1) {
  const relevant = replies.filter(c => c.high >= target);
  if (!relevant.length) return;
  if (target === .5) {
    const lengths: number[] = [];
    let complete = true;
    for (const c of relevant) {
      if (!c.exact || c.steps === undefined) { complete = false; continue; }
      const d = asDraws(c.steps);
      lengths.push(...d.draws);
      complete &&= d.complete;
    }
    const draws = drawLengths(unique(lengths), complete);
    return previous ? afterMove(draws) : draws;
  }
  const choose = target ? Math.min : Math.max;
  const lower = choose(...relevant.map(c => earliest(c.steps)));
  const upper = choose(...relevant.map(c => latest(c.steps)));
  return interval(lower + previous, upper === Infinity ? 0 : upper + previous);
}

export function optimalDistance(choices: readonly RatingCandidate[], target: number) {
  return combined(choices, target, 0);
}

export function replyDistance(replies: RatingCandidate[], target: number) {
  return combined(replies, target, 1);
}
