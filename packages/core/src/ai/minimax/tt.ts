import { MAX_CELLS, MAX_MOVES, MOVE_BY_CODE, moveCode } from '../../grid';
import { createRng } from '../../rng';
import type { ScoringState, StandardState } from '../../rules';
import type { Move } from '../../types';

type State = ScoringState | StandardState;

export interface StateHash {
  readonly key: number;
  readonly verify: number;
}

export const TT_EXACT = 0;
export const TT_LOWER = 1;
export const TT_UPPER = 2;

// 两个局面共用一组位置，优先替换搜索较浅的条目。命中必须同时核对两份局面值。
export class TranspositionTable {
  readonly #mask: number;
  readonly #keys: Int32Array;
  readonly #checks: Int32Array;
  readonly #ratings: Float64Array;
  readonly #flags: Uint8Array;
  readonly #depths: Uint16Array;
  readonly #moves: Uint16Array;

  constructor(depth: number) {
    const n = 1 << (depth <= 5 ? 12 : depth <= 7 ? 15 : 18);
    this.#mask = n - 2;
    this.#keys = new Int32Array(n);
    this.#checks = new Int32Array(n);
    this.#ratings = new Float64Array(n);
    this.#depths = new Uint16Array(n);
    this.#flags = new Uint8Array(n);
    this.#moves = new Uint16Array(n);
  }

  #matches(i: number, key: number, verify: number) {
    return this.#keys[i] === key && this.#checks[i] === verify && this.#depths[i] !== 0;
  }

  get(key: number, verify: number) {
    let i = key & this.#mask;
    if (!this.#matches(i, key, verify)) {
      i++;
      if (!this.#matches(i, key, verify)) return;
    }
    return {
      score: this.#ratings[i]!, flag: this.#flags[i]!, depth: this.#depths[i]!,
      move: MOVE_BY_CODE[this.#moves[i]!]!,
    };
  }

  set(key: number, verify: number, depth: number, score: number, flag: number, move: Move) {
    let i = key & this.#mask;
    if (!this.#matches(i, key, verify) && (this.#matches(i + 1, key, verify) ||
        this.#depths[i]! > this.#depths[i + 1]!)) i++;
    if (depth < this.#depths[i]!) return;
    this.#keys[i] = key;
    this.#checks[i] = verify;
    this.#ratings[i] = score;
    this.#flags[i] = flag;
    this.#depths[i] = depth;
    this.#moves[i] = moveCode(move);
  }
}

// 每个格和宫分别为双方留一项，宫主在不封锁宫的玩法下无法从棋子推断。
const OWNER = 2 * MAX_MOVES;
const TURN = OWNER + 2 * MAX_CELLS;
const TURN_STATES = 2 * (MAX_CELLS + 1);
const rng = createRng(8142);
const table = () => Int32Array.from({ length: TURN + 3 * TURN_STATES }, () => rng.int(2 ** 32));
const keys = table();
const checks = table();

function turn(state: State) {
  const last = 'lastClaim' in state ? state.lastClaim : null;
  return TURN + ((last ?? -1) + 1) * TURN_STATES + 2 * ((state.nextBoard ?? -1) + 1) + state.current;
}

export function hashState(s: State): StateHash {
  const { cols, rows, k } = s.grid;
  const mode = 'scores' in s
    ? 32 + 4 * Number(s.crossLines) + ['moves', 'first', 'second', 'none'].indexOf(s.tieBreak)
    : (s.target ?? 0) + (s.race ? 64 : 0);
  const lock = ['line', 'anyStuck', 'bothStuck', 'never'].indexOf(s.lockWhen);
  const setup = cols | (rows << 3) | (k << 6) | (lock << 9) | (Number(s.lockRoute === 'end') << 11) | (mode << 12);
  let key = Math.imul(setup, 0x9e3779b9);
  let verify = setup;
  for (const to of s.routes) {
    key = Math.imul(key ^ to, 0x85ebca6b);
    verify = Math.imul(verify ^ to, 0x9e3779b9);
  }
  key ^= keys[turn(s)]!;
  verify ^= checks[turn(s)]!;
  for (let i = 0; i < s.cells.length; i++) {
    if (!s.cells[i]) continue;
    const at = 2 * i + s.cells[i]! - 1;
    key ^= keys[at]!;
    verify ^= checks[at]!;
  }
  if (s.owners) for (let b = 0; b < s.owners.length; b++) {
    if (s.owners[b] === null) continue;
    const at = OWNER + 2 * b + s.owners[b]!;
    key ^= keys[at]!;
    verify ^= checks[at]!;
  }
  return { key, verify };
}

export function hashAfterMove(previous: StateHash, parent: State, child: State, move: Move): StateHash {
  const at = 2 * (move.board * parent.grid.cells + move.cell) + parent.current;
  const from = turn(parent);
  const to = turn(child);
  let key = previous.key ^ keys[at]! ^ keys[from]! ^ keys[to]!;
  let verify = previous.verify ^ checks[at]! ^ checks[from]! ^ checks[to]!;
  if (parent.owners !== child.owners) {
    const owner = OWNER + 2 * move.board + parent.current;
    key ^= keys[owner]!;
    verify ^= checks[owner]!;
  }
  return { key, verify };
}
