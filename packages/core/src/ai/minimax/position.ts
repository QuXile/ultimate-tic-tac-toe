import { asBoardId, type Grid, type Mark, type Move, type Player } from '../../grid';
import { lineMasks, newLines, winningCells } from '../../grid/line-masks';
import { playableAt, stuck } from '../../mechanics/locking';
import type { ScoringState, StandardState } from '../../rules';
import { finish, rankOf } from '../../rules/result';
import { other } from '../../types';
import { CrossLines, localEvaluator, macroValue } from './eval';
import { MATE } from './iteration';
import { hashState, updateHash } from './tt';

type Pair = [number, number];

export class Frame {
  current: Player = 0;
  nextBoard: number | null = null;
  lastClaim: Player | null = null;
  ply = 0;
  open = 0;
  owned: Pair = [0, 0];
  scores: Pair = [0, 0];
  threats: Pair = [0, 0];
  goals: Pair = [0, 0];
  local = 0;
  macro = 0;
  key = 0;
  verify = 0;
  result: number | null = null;
  moves: Move[] = [];
  ranks: number[] = [];
  killer: Move | null = null;
}

// 各层只保留局面摘要。搜索共用一份棋子位图，退回上一层只需清空刚落的一格。
export class Position {
  readonly root = new Frame();
  readonly grid: Grid;
  readonly masks;
  readonly full: number;
  readonly target: number;
  readonly scoring: boolean;
  readonly end: boolean;
  private readonly valueOfBoard;
  readonly cross?: CrossLines;
  readonly cells: Mark[];
  readonly marks: [Int32Array, Int32Array];

  constructor(readonly state: StandardState | ScoringState) {
    const { grid } = state;
    this.grid = grid;
    this.full = (1 << grid.cells) - 1;
    this.masks = lineMasks(grid);
    this.cells = state.cells.slice();
    this.marks = [new Int32Array(grid.boards), new Int32Array(grid.boards)];
    this.scoring = 'scores' in state;
    this.end = state.lockRoute === 'end';
    this.valueOfBoard = localEvaluator(this.masks, grid.cells, this.scoring, this.end);
    this.target = 'scores' in state ? 0 : state.target ?? 0;
    const f = this.root;
    Object.assign(f, hashState(state));
    f.current = state.current;
    f.nextBoard = state.nextBoard;
    if ('scores' in state) {
      f.scores = [...state.scores];
      if (state.crossLines) this.cross = new CrossLines(grid, this.cells, this.end);
    } else {
      f.lastClaim = state.lastClaim;
    }
    for (let b = 0; b < grid.boards; b++) {
      for (let c = 0; c < grid.cells; c++) {
        const mark = this.cells[b * grid.cells + c];
        if (!mark) continue;
        const side = this.marks[mark - 1]!;
        side[b] = side[b]! | (1 << c);
        f.ply++;
      }
      const owner = 'scores' in state ? null : state.owners[b];
      if (owner != null) {
        f.owned[owner] |= 1 << b;
        f.scores[owner]++;
      }
      if (!playableAt(state, grid, asBoardId(b))) continue;
      f.open |= 1 << b;
      if (owner != null) continue;
      this.refresh(f, b);
      if (!this.cross) f.local += this.local(b);
    }
    if (this.cross) f.local = this.cross.total(f.open);
    if (!this.scoring) this.macro(f);
  }

  empty(b: number) {
    return this.full ^ (this.marks[0][b]! | this.marks[1][b]!);
  }

  private local(b: number) {
    return this.valueOfBoard(this.marks[0][b]!, this.marks[1][b]!);
  }

  private refresh(f: Frame, b: number) {
    const empty = this.empty(b);
    if (winningCells(this.masks, this.marks[0][b]!, empty)) f.threats[0] |= 1 << b;
    if (winningCells(this.masks, this.marks[1][b]!, empty)) f.threats[1] |= 1 << b;
  }

  private macro(f: Frame) {
    const free = f.open & ~(f.owned[0] | f.owned[1]);
    f.macro = macroValue(this.masks, f, this.target);
    for (const p of [0, 1] as const) {
      f.goals[p] = this.target ? (f.scores[p] + 1 === this.target ? free : 0)
        : winningCells(this.masks, f.owned[p], free);
    }
  }

  play(f: Frame, move: Move, child: Frame, leaf = false) {
    const { board: b, cell: c } = move;
    const { state, masks, marks } = this;
    const p = f.current;
    const index = b * this.grid.cells + c;
    const bit = 1 << b;
    const neutral = !((f.owned[0] | f.owned[1]) & bit);
    const before = neutral && !this.cross ? this.local(b) : 0;
    marks[p][b] = marks[p][b]! | (1 << c);
    this.cells[index] = p ? 2 : 1;
    const made = neutral ? newLines(masks, marks[p][b]!, c) : 0;
    const remaining = this.empty(b);
    const closed = !remaining || (state.lockWhen === 'line' ? made > 0 :
      state.lockWhen !== 'never' && stuck(masks, marks[0][b]!, marks[1][b]!, state.lockWhen));
    const claim = !this.scoring && made > 0;
    const active = !closed && neutral && !claim;
    const to = state.routes[c]!;
    child.open = closed ? f.open & ~bit : f.open;
    const available = child.open & (1 << to);
    child.nextBoard = available || this.end ? to : null;
    child.ply = f.ply + 1;
    child.current = other(p);
    child.lastClaim = claim && 'race' in state && state.race ? p : f.lastClaim;
    child.local = f.local;
    child.macro = f.macro;
    child.result = null;
    for (const side of [0, 1] as const) {
      child.owned[side] = f.owned[side];
      child.scores[side] = f.scores[side];
      child.goals[side] = f.goals[side];
      child.threats[side] = f.threats[side] & ~bit;
    }
    if (this.cross) {
      this.cross.advance(child, index, p);
      if (closed && remaining) child.local = this.cross.total(child.open);
    } else {
      if (this.scoring) child.scores[p] += made;
      child.local -= before;
      if (active) child.local += this.local(b);
    }
    if (active && !(leaf && this.scoring && !this.end)) this.refresh(child, b);
    if (claim) {
      child.owned[p] |= bit;
      child.scores[p]++;
      if (f.goals[p] & bit) child.result = child.ply - MATE;
    }
    if (!this.scoring && (claim || closed)) this.macro(child);
    if (child.result === null && (!child.open || (this.end && !available))) {
      const outcome = 'scores' in state
        ? rankOf(child.scores, [(child.ply + 1) >> 1, child.ply >> 1], state.tieBreak)
        : finish(-1, this.target || state.race ? child.scores : undefined, child.lastClaim);
      child.result = outcome.kind !== 'win' ? 0 : outcome.winner === p ? child.ply - MATE : MATE - child.ply;
    }
    if (!leaf) updateHash(f, child, index, claim ? b : -1);
  }

  undo(f: Frame, { board, cell }: Move) {
    const side = this.marks[f.current];
    side[board] = side[board]! ^ (1 << cell);
    this.cells[board * this.grid.cells + cell] = 0;
  }
}
