import { flatLineTable, linePeers, type Grid } from '../../grid';
import type { LineMasks } from '../../grid/line-masks';
import type { Mark, Player } from '../../types';
import { MATE } from './iteration';
import type { Frame } from './position';

const CLAIM = 120;
// 下标为还缺的格数。成线与占宫的实际分数单独计算。
const LOCAL = [0, 32, 7, 2, 1];
const MACRO = [0, 88, 14, 4, 1];
const POINTS = [0, 65, 39, 23, 11];
const EARLY_END = [0, 38, 13, 5, 2];

function count(bits: number) {
  let n = 0;
  while (bits) {
    bits &= bits - 1;
    n++;
  }
  return n;
}

function lines(masks: LineMasks, x: number, o: number, blocked: number, values: number[]) {
  let total = 0;
  let xThreats = 0;
  let oThreats = 0;
  for (let i = 0; i < masks.all.length; i++) {
    const line = masks.all[i]!;
    if (line & blocked) continue;
    const a = line & x;
    const b = line & o;
    if (!!a === !!b) continue;
    const missing = line ^ (a | b);
    const n = count(missing);
    if (n === 1 && values === LOCAL) {
      if (a) xThreats |= missing;
      else oThreats |= missing;
    } else {
      total += a ? values[n]! : -values[n]!;
    }
  }
  if (values !== LOCAL) return total;
  const fork = (threats: number) => !threats ? 0 : (threats & (threats - 1)) ? 56 : LOCAL[1]!;
  return Math.max(-80, Math.min(80, total + fork(xThreats) - fork(oThreats)));
}

const cache = new WeakMap<LineMasks, Map<number[], Int16Array>>();
const ternary = new Uint16Array(512);
for (let i = 1; i < ternary.length; i++) ternary[i] = 3 * ternary[i >> 1]! + (i & 1);

export function localEvaluator(masks: LineMasks, width: number, scoring: boolean, end: boolean) {
  const weights = scoring ? (end ? EARLY_END : POINTS) : LOCAL;
  if (width > 9) return (x: number, o: number) => lines(masks, x, o, 0, weights);
  let tables = cache.get(masks);
  if (!tables) cache.set(masks, tables = new Map());
  let values = tables.get(weights);
  if (!values) tables.set(weights, values = new Int16Array(3 ** width));
  return (x: number, o: number) => {
    const key = ternary[x]! + 2 * ternary[o]!;
    if (!values[key]) values[key] = 4096 + lines(masks, x, o, 0, weights);
    return values[key]! - 4096;
  };
}

export function macroValue(masks: LineMasks, f: Frame, target: number) {
  const [x, o] = f.owned;
  const claims = CLAIM * (f.scores[0] - f.scores[1]);
  return target ? claims : claims + lines(masks, x, o, ~(f.open | x | o), MACRO);
}

// 跨宫连线的格子可能分属不同宫。平时只看经过落点的线，有宫被封时才重算。
export class CrossLines {
  readonly peers;
  readonly weights;
  constructor(readonly grid: Grid, readonly cells: Mark[], end: boolean) {
    this.peers = linePeers(grid, true);
    this.weights = end ? EARLY_END : POINTS;
  }

  total(open: number) {
    const { starts, slots } = flatLineTable(this.grid);
    let value = 0;
    for (let i = 0; i < starts.length - 1; i++) {
      let x = 0;
      let o = 0;
      for (let j = starts[i]!; j < starts[i + 1]!; j++) {
        const at = slots[j]!;
        const mark = this.cells[at];
        if (mark === 1) x++;
        else if (mark === 2) o++;
        else if (!(open & (1 << Math.floor(at / this.grid.cells)))) { x = o = 1; break; }
      }
      if (!!x !== !!o) value += x ? this.weights[this.grid.k - x]! : -this.weights[this.grid.k - o]!;
    }
    return value;
  }

  advance(f: Frame, at: number, me: Player) {
    const { starts, slots } = this.peers;
    const { k, cells } = this.grid;
    let delta = 0;
    for (let i = starts[at]!; i < starts[at + 1]!; i += k - 1) {
      let mine = 0;
      let theirs = 0;
      for (let j = i; j < i + k - 1; j++) {
        const index = slots[j]!;
        const mark = this.cells[index];
        if (mark === me + 1) mine++;
        else if (mark) theirs++;
        else if (!(f.open & (1 << Math.floor(index / cells)))) { mine = theirs = 1; break; }
      }
      if (mine && theirs) continue;
      if (mine === k - 1) f.scores[me]++;
      if (theirs) delta += this.weights[k - theirs]!;
      else delta += this.weights[k - mine - 1]! - (mine ? this.weights[k - mine]! : 0);
    }
    f.local += me ? -delta : delta;
  }
}

export function evaluate(f: Frame, scoring: boolean, end: boolean) {
  const p = f.current;
  const allowed = f.nextBoard === null ? f.open : 1 << f.nextBoard;
  const take = allowed & f.threats[p];
  if (take & f.goals[p]) return MATE - f.ply - 1;
  const defend = allowed & f.threats[p ^ 1]!;
  const value = f.local + (scoring ? 100 * (f.scores[0] - f.scores[1]) : f.macro);
  let bonus = f.nextBoard === null ? (scoring ? 25 : 20) : 0;
  if (!scoring || end) {
    if (take) bonus += scoring ? 54 : 64;
    else if (defend) bonus += scoring ? 32 : 20;
  }
  return (p ? -value : value) + bonus;
}
