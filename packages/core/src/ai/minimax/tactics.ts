import { lineMasks, winningCells } from '../../grid/line-masks';
import { lockOf, type LockedState, type MechState } from '../../mechanics';
import { asBoardId, type BoardId, type Grid } from '../../grid';
import type { Move, Player } from '../../types';
import { positionValue } from './shared';

export class Tactics {
  readonly #grid: Grid;
  readonly #lines: ReturnType<typeof lineMasks>;
  readonly #full: number;
  readonly #cache?: Int16Array;
  readonly #marks: [Int32Array, Int32Array];
  readonly wins: [Int32Array, Int32Array];
  readonly position: Int32Array;
  readonly owned: [number, number] = [0, 0];
  playable = 0;

  constructor(state: LockedState, grid: Grid) {
    this.#grid = grid;
    this.#lines = lineMasks(grid);
    this.#full = (1 << grid.cells) - 1;
    if (grid.cells <= 9 && state.owners) {
      this.#cache = this.#lines.potential ??= new Int16Array(1 << (grid.cells * 2));
    }
    this.#marks = [new Int32Array(grid.boards), new Int32Array(grid.boards)];
    this.wins = [new Int32Array(grid.boards), new Int32Array(grid.boards)];
    this.position = new Int32Array(grid.cells);
    for (let b = 0; b < grid.boards; b++) {
      this.position[b] = positionValue(b, grid.cols, grid.rows);
      const base = b * grid.cells;
      for (let c = 0; c < grid.cells; c++) {
        const mark = state.cells[base + c];
        if (mark === 1 || mark === 2) {
          const side = this.#marks[mark - 1]!;
          side[b] = side[b]! | (1 << c);
        }
      }
      this.#refresh(state, asBoardId(b));
    }
  }

  toggle(state: LockedState, move: Move, actor: Player): void {
    const side = this.#marks[actor];
    side[move.board] = side[move.board]! ^ (1 << move.cell);
    this.#refresh(state, move.board);
  }

  #refresh(state: LockedState, board: BoardId): void {
    const p0 = this.#marks[0][board]!;
    const p1 = this.#marks[1][board]!;
    const empty = this.#full & ~(p0 | p1);
    this.wins[0][board] = winningCells(this.#lines, p0, empty);
    this.wins[1][board] = winningCells(this.#lines, p1, empty);
    const bit = 1 << board;
    const owner = state.owners?.[board];
    this.owned[0] = (this.owned[0] & ~bit) | (owner === 0 ? bit : 0);
    this.owned[1] = (this.owned[1] & ~bit) | (owner === 1 ? bit : 0);
    const open = empty !== 0 && !lockOf(state.cells, this.#grid, board, state.lockWhen, state.owners);
    this.playable = (this.playable & ~bit) | (open ? bit : 0);
  }

  // 尚未分出归属的宫按未受阻的连线估值。占宫时移除该宫的潜力，改用大盘估值。
  #local(mine: number, theirs: number): number {
    const key = mine | (theirs << this.#grid.cells);
    const cache = this.#cache;
    if (cache && cache[key]) return cache[key]! - 1024;
    let score = 0;
    for (const mask of this.#lines.all) {
      const x = mine & mask;
      const o = theirs & mask;
      if ((!x && !o) || (x && o)) continue;
      const missing = mask ^ (x | o);
      const points = (missing & (missing - 1)) === 0 ? 9 : 2;
      score += x ? points : -points;
    }
    if (cache) cache[key] = score + 1024;
    return score;
  }

  totalPotential(state: LockedState, actor: Player): number {
    let value = 0;
    for (let b = 0; b < this.#grid.boards; b++) {
      if (state.owners?.[b] === null) {
        value += this.#local(this.#marks[actor][b]!, this.#marks[actor === 0 ? 1 : 0][b]!);
      }
    }
    return value;
  }

  potential(state: LockedState, { board, cell }: Move, actor: Player): number {
    if (state.owners?.[board] !== null) return 0;
    const x = this.#marks[actor][board]!;
    const o = this.#marks[actor === 0 ? 1 : 0][board]!;
    const bit = 1 << cell;
    if (this.wins[actor][board]! & bit) return -this.#local(x, o);
    if (this.#cache) return this.#local(x | bit, o) - this.#local(x, o);
    // 大棋盘只更新经过落点的线。
    let change = 0;
    for (const mask of this.#lines.through[cell]!) {
      const mine = x & mask;
      const theirs = o & mask;
      if (mine && theirs) continue;
      const missing = theirs ? mask ^ theirs : mask ^ (mine | bit);
      change += ((missing & (missing - 1)) === 0 ? 9 : 2) - (mine ? 2 : 0);
    }
    return change;
  }

  macroWins(player: Player, target?: number): number {
    if (target) {
      let need = target;
      for (let bits = this.owned[player]; bits; bits &= bits - 1) need--;
      return need === 1 ? this.playable & ~(this.owned[0] | this.owned[1]) : 0;
    }
    return winningCells(this.#lines, this.owned[player], this.playable & ~(this.owned[0] | this.owned[1]));
  }

  stableAfter(state: MechState, move: Move, actor: Player): boolean {
    const board = move.board;
    if (state.lockWhen !== 'never' && state.lockWhen !== 'line') return false;
    if (state.lockWhen === 'line' || state.owners?.[board] === null) {
      if (this.wins[actor][board]! & (1 << move.cell)) return false;
    }
    if (state.lockRoute === 'end' && !(this.playable & (1 << state.routes[move.cell]!))) return false;
    const remaining = this.#full & ~(this.#marks[0][board]! | this.#marks[1][board]! | (1 << move.cell));
    return remaining !== 0;
  }
}
