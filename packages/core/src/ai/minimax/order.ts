import { MAX_CELLS, MAX_MOVES, MOVE_BY_CODE, moveCode, type Move } from '../../grid';
import { winningCells } from '../../grid/line-masks';
import { quotientMoves, symmetryMask } from '../../mechanics';
import { other } from '../../types';
import type { Frame, Position } from './position';

const first = (bits: number) => 31 - Math.clz32(bits & -bits);

export class MoveOrder {
  readonly history = [new Int16Array(MAX_MOVES), new Int16Array(MAX_MOVES)];

  constructor(readonly pos: Position) {}

  cutoff(f: Frame, move: Move, depth: number) {
    f.killer = move;
    const history = this.history[f.current]!;
    const i = moveCode(move);
    const bonus = Math.min(256, depth * depth);
    history[i] = history[i]! + bonus - ((history[i]! * bonus) >> 10);
  }

  private generate(f: Frame) {
    const { moves } = f;
    moves.length = 0;
    for (let boards = f.nextBoard === null ? f.open : 1 << f.nextBoard; boards; boards &= boards - 1) {
      const b = first(boards);
      for (let cells = this.pos.empty(b); cells; cells &= cells - 1) {
        moves.push(MOVE_BY_CODE[b * MAX_CELLS + first(cells)]!);
      }
    }
    return moves;
  }

  moves(f: Frame, depth: number, hint?: Move, initial?: readonly Move[]) {
    const { grid, state, cells, marks, masks } = this.pos;
    const legal = initial ? [...initial] : this.generate(f);
    const moves = f.ply < 3
      ? quotientMoves(grid, legal, symmetryMask(grid, { cells, routes: state.routes, nextBoard: f.nextBoard }, f.ply))
      : legal;
    if (moves.length < 2 || (depth === 1 && this.pos.scoring && !initial)) return moves;
    const p = f.current;
    const q = other(p);
    const { ranks } = f;
    let last = -1;
    let take = 0;
    let block = 0;
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i]!;
      const { board: b, cell: c } = move;
      if (last !== b) {
        last = b;
        const empty = this.pos.empty(b);
        take = f.threats[p] & (1 << b) ? winningCells(masks, marks[p][b]!, empty) : 0;
        block = f.threats[q] & (1 << b) ? winningCells(masks, marks[q][b]!, empty) : 0;
      }
      const at = 1 << c;
      const to = state.routes[c]!;
      const closes = this.pos.empty(b) === at || (state.lockWhen === 'line' && (take & at));
      const available = closes ? f.open & ~(1 << b) : f.open;
      const forced = available & (1 << to);
      const reply = forced || available;
      let rank = this.history[p]![moveCode(move)]! + masks.through[c]!.length * 24;
      if (move === f.killer) rank += 700;
      if (move === hint) rank += 100000;
      if (take & at) rank += f.goals[p] & (1 << b) ? 30000 : 1600;
      if (block & at) rank += f.goals[q] & (1 << b) ? 3000 : 650;
      if (!forced && this.pos.end) {
        rank += f.scores[p] >= f.scores[q] ? 5000 : -5000;
      } else {
        if (!forced) rank -= 550;
        const danger = reply & f.threats[q] & ((block & ~at) ? -1 : ~(1 << b));
        if (danger) rank -= danger & f.goals[q] ? 10000 : 1100;
      }
      let j = i;
      while (j > 0 && rank > ranks[j - 1]!) {
        ranks[j] = ranks[j - 1]!;
        moves[j] = moves[j - 1]!;
        j--;
      }
      ranks[j] = rank;
      moves[j] = move;
    }
    return moves;
  }
}
