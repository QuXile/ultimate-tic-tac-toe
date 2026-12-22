import { lineMasks, newLines, winningCells } from '../grid/line-masks';
import { linePeers, moveAt, type Grid } from '../grid';
import { lockOf, stuck } from '../mechanics/locking';
import type { LockRoute, LockWhen } from '../mechanics';
import type { BoardId, CellId, Move, Outcome, Player, Rng } from '../types';
import { asBoardId, asCellId, other } from '../types';

interface FastPlayoutResult {
  readonly outcome: Outcome;
  readonly plies: number;
}

interface Expansion extends FastPlayoutResult {
  readonly move: Move;
  readonly replies: number;
  readonly proven: boolean;
  readonly losesNext?: boolean;
  readonly prior?: number;
  readonly margin?: number;
}

export interface FastPlayoutRunner {
  readonly canEndInTwo: boolean;
  readonly scoring: boolean;
  prior?(move: Move): number;
  runWith(rng: Rng, cap: number): FastPlayoutResult;
  expand(rng: Rng, cap: number, path: readonly Move[], choice: Move | number): Expansion;
}

interface PlayoutPlan {
  readonly lockWhen: LockWhen;
  readonly lockRoute: LockRoute;
  readonly crossLines?: boolean;
  initialScore(): readonly [number, number];
  initialCounts(): readonly [number, number];
  gameOver(score: readonly [number, number], counts: readonly [number, number], winner: number, lastClaim: Player | null): Outcome;
}

interface Start {
  readonly routes: readonly BoardId[];
  readonly cells: ArrayLike<number>;
  readonly target?: number;
  readonly race?: boolean;
  readonly lastClaim?: Player | null;
  readonly owners?: ArrayLike<number | null>;
  readonly opening: readonly Move[] | null;
  readonly nextBoard: number | null;
  readonly current: Player;
}

// 一个宫最多 25 格，按低 13 位和高 12 位查找第 n 个空位。
const POP = new Uint8Array(8192);
const SELECT = new Uint8Array(8192 * 13);
for (let mask = 1; mask < 8192; mask++) {
  let n = 0;
  for (let bits = mask; bits; bits &= bits - 1) SELECT[mask * 13 + n++] = 31 - Math.clz32(bits & -bits);
  POP[mask] = n;
}

function sizeOf(mask: number): number {
  return POP[mask & 8191]! + POP[mask >>> 13]!;
}

function cellAt(mask: number, rank: number): CellId {
  if (mask < 8192) return asCellId(SELECT[mask * 13 + rank]!);
  const part = mask & 8191;
  const count = POP[part]!;
  return asCellId(rank < count ? SELECT[part * 13 + rank]! : 13 + SELECT[(mask >>> 13) * 13 + rank - count]!);
}

function crossScore(grid: Grid, marks: Int32Array, offset: number, rows: Int32Array): number {
  const { rows: height, cols: width, k } = grid;
  const slice = (1 << width) - 1;
  for (let b = 0; b < grid.boards; b += width) {
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = width - 1; x >= 0; x--) {
        row = (row << width) | ((marks[offset + b + x]! >>> (width * y)) & slice);
      }
      rows[b / width * height + y] = row;
    }
  }
  let score = 0;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!;
    if (row === 0) continue;
    let horizontal = row;
    for (let i = 1; i < k; i++) horizontal &= row >>> i;
    score += sizeOf(horizontal);
    if (y + k > rows.length) continue;
    let vertical = row;
    let rising = row;
    let falling = row;
    for (let i = 1; i < k; i++) {
      const next = rows[y + i]!;
      vertical &= next;
      rising &= next << i;
      falling &= next >>> i;
    }
    score += sizeOf(vertical) + sizeOf(rising) + sizeOf(falling);
  }
  return score;
}

export function fastPlayoutEngine(grid: Grid, state: Start, plan: PlayoutPlan): FastPlayoutRunner {
  const { boards, cells: width } = grid;
  const standard = state.owners !== undefined;
  const cross = plan.crossLines === true;
  const lockLine = plan.lockWhen === 'line';
  const inspect = plan.lockWhen === 'anyStuck' || plan.lockWhen === 'bothStuck';
  const masks = lineMasks(grid);
  const marks = new Int32Array(2 * boards);
  const owners: [number, number] = [0, 0];
  const available = new Int32Array(boards);
  const full = (1 << width) - 1;
  let total = 0;
  let open = 0;
  let minFree = width;
  for (let b = 0; b < boards; b++) {
    const owner = state.owners?.[b];
    if (owner === 0 || owner === 1) owners[owner] |= 1 << b;
    const base = b * width;
    let first = 0;
    let second = 0;
    for (let c = 0; c < width; c++) {
      const value = state.cells[base + c]!;
      if (value === 1) first |= 1 << c;
      else if (value === 2) second |= 1 << c;
    }
    marks[b] = first;
    marks[boards + b] = second;
    const locked = inspect || !standard && lockLine ? lockOf(state.cells, grid, asBoardId(b), plan.lockWhen, state.owners) : lockLine && owner != null;
    if (!locked) {
      const free = full ^ (first | second);
      available[b] = free;
      const count = sizeOf(free);
      if (count) open++;
      total += count;
      minFree = Math.min(minFree, count);
    }
  }

  const initial = plan.initialScore();
  const startCounts = plan.initialCounts();
  const score: [number, number] = [initial[0], initial[1]];
  const counts: [number, number] = [startCounts[0], startCounts[1]];
  const rows = cross ? new Int32Array(grid.rows * grid.rows) : null;
  if (rows) {
    score[0] -= crossScore(grid, marks, 0, rows);
    score[1] -= crossScore(grid, marks, boards, rows);
  }
  let winner = -1;
  const target = state.target;
  if (target) {
    if (initial[0] >= target) winner = 0;
    else if (initial[1] >= target) winner = 1;
  } else if (standard) {
    for (const line of masks.all) {
      if ((owners[0] & line) === line) { winner = 0; break; }
      if ((owners[1] & line) === line) { winner = 1; break; }
    }
  }
  // 整棵树只保存走法。每次从根恢复位图，沿选中的路径落子，继续模拟到终局。
  const table = masks.completions;
  // 跨宫且需要整行成线时，宫内补线会漏掉大多数跨界机会。
  const guide = !cross || grid.k < Math.max(grid.cols, grid.rows);
  const threats = table || !guide ? null : marks.map(mark => winningCells(masks, mark, full));
  const initialThreats = threats?.slice();
  const startMarks = marks.slice();
  const startFree = available.slice();
  const startOwners = owners.slice();
  const startScore = score.slice();
  const opening = state.opening?.filter(m => available[m.board]! & (1 << m.cell));

  function completions(actor: Player, board: number) {
    const at = actor * boards + board;
    return (table ? table[marks[at]!]! : threats![at]!) & available[board]!;
  }

  function freeClaims(actor: Player) {
    let take = 0;
    for (let bits = full & ~(owners[0] | owners[1]); bits; bits &= bits - 1) {
      const b = 31 - Math.clz32(bits & -bits);
      if (completions(actor, b)) take |= 1 << b;
    }
    return !take || target ? take : winningCells(masks, owners[actor], take) || take;
  }

  function simulate(rng: Rng, cap: number, path: readonly Move[], choice?: Move | number) {
    marks.set(startMarks);
    threats?.set(initialThreats!);
    available.set(startFree);
    owners[0] = startOwners[0]!;
    owners[1] = startOwners[1]!;
    score[0] = startScore[0]!;
    score[1] = startScore[1]!;
    counts[0] = startCounts[0];
    counts[1] = startCounts[1];
    let wonBy = winner;
    let lastClaim = state.lastClaim ?? null;
    let left = total;
    let next = state.nextBoard;
    let actor = state.current;
    let step = 0;
    const prefix = choice === undefined ? 0 : path.length + 1;
    let move: Move | undefined;
    let replies = 0;
    let prior = 0;
    let choicesBy = 0;
    while (wonBy < 0 && step < prefix + cap && left > 0) {
      let board: BoardId;
      let cell: CellId;
      const expanding = step === path.length && choice !== undefined;
      const forced = step < path.length ? path[step] : expanding && typeof choice === 'object' ? choice : undefined;
      if (forced) {
        board = forced.board;
        cell = forced.cell;
      } else if (step === 0 && opening) {
        if (!opening.length) break;
        const first = opening[rng.int(opening.length)]!;
        board = first.board;
        cell = first.cell;
      } else if (next !== null) {
        const mask = available[next]!;
        if (!mask) break;
        board = asBoardId(next);
        let choices = mask;
        if (guide && prefix && !expanding && !((owners[0] | owners[1]) & (1 << board))) {
          choices = completions(actor, board) || completions(other(actor), board) || mask;
        }
        cell = (choices & (choices - 1)) === 0
          ? asCellId(31 - Math.clz32(choices))
          : cellAt(choices, expanding ? choice as number : rng.int(sizeOf(choices)));
      } else {
        const take = prefix && !expanding && standard ? freeClaims(actor) : 0;
        if (take) {
          board = asBoardId(cellAt(take, rng.int(sizeOf(take))));
          const choices = completions(actor, board);
          cell = cellAt(choices, rng.int(sizeOf(choices)));
        } else {
          let rank = expanding ? choice as number : rng.int(left);
          let b = 0;
          while (rank >= sizeOf(available[b]!)) rank -= sizeOf(available[b++]!);
          board = asBoardId(b);
          cell = cellAt(available[b]!, rank);
        }
      }
      if (choicesBy !== 3 && step >= prefix) {
        const mask = available[board]!;
        if (next === null ? left > 1 : mask & (mask - 1)) choicesBy |= 1 << actor;
      }
      const at = actor * boards + board;
      const mine = marks[at]! | (1 << cell);
      marks[at] = mine;
      let completed = 0;
      if (threats) {
        const lines = masks.through[cell]!;
        let wins = threats[at]!;
        for (let i = 0; i < lines.length; i++) {
          const missing = lines[i]! & ~mine;
          if (!missing) completed++;
          else if ((missing & (missing - 1)) === 0) wins |= missing;
        }
        threats[at] = wins;
      } else if (!cross || lockLine) completed = newLines(masks, mine, cell);
      let locked = false;
      if (standard) {
        const bit = 1 << board;
        if (expanding && target && !((owners[0] | owners[1]) & bit)) {
          prior = completed ? 1 : completions(other(actor), board) & (1 << cell) ? 0.55
            : 0.05 * (masks.through[cell]!.length - 2);
        }
        if (!((owners[0] | owners[1]) & bit) && completed) {
          const won = owners[actor] | bit;
          owners[actor] = won;
          score[actor]++;
          if (state.race) lastClaim = actor;
          if (target ? score[actor] >= target : newLines(masks, won, board)) wonBy = actor;
          locked = lockLine;
        }
      } else {
        locked = lockLine && completed > 0;
        if (!cross) score[actor] += completed;
        counts[actor]++;
      }
      if (inspect) locked = stuck(masks, marks[board]!, marks[boards + board]!, plan.lockWhen);
      const remaining = available[board]! & ~(1 << cell);
      left -= locked ? sizeOf(remaining) + 1 : 1;
      available[board] = locked ? 0 : remaining;
      const destination = state.routes[cell]!;
      next = plan.lockRoute === 'free' && !available[destination] ? null : destination;
      actor = other(actor);
      step++;
      if (expanding) {
        move = moveAt(board, cell);
        replies = wonBy >= 0 ? 0 : next === null ? left : sizeOf(available[next]!);
        if (target) {
          if (next === null) prior -= 0.75;
          else if (!((owners[0] | owners[1]) & (1 << next)) && completions(actor, next)) prior -= 1.1;
        }
      }
    }
    const truncated = wonBy < 0 && left > 0 && (next === null || available[next] !== 0);
    if (rows && !truncated) {
      score[0] += crossScore(grid, marks, 0, rows);
      score[1] += crossScore(grid, marks, boards, rows);
    }
    const outcome: Outcome = truncated ? { kind: 'draw' } : plan.gameOver(score, counts, wonBy, lastClaim);
    const losesNext = cap === 0 && prefix === 1 && replies && standard && !countAtEnd
      ? canWin(actor, next) : undefined;
    // 模拟中若只有赢家有过选择，输家无法偏离这条路径。和棋要求双方全程只有一种应法。
    const proven = !truncated && (!choicesBy || outcome.kind === 'win' && choicesBy === (1 << outcome.winner));
    const margin = standard || truncated ? 0 : score[state.current] - score[other(state.current)];
    return { outcome, plies: step - prefix, move: move!, replies, losesNext, proven, prior, margin };
  }

  function runWith(rng: Rng, cap: number): FastPlayoutResult {
    const { outcome, plies } = simulate(rng, cap, []);
    return { outcome, plies };
  }
  // 两手最多封住两个宫。自由转向时只有剩两宫以内才需要考虑无处可走。
  const mayRunOut = plan.lockRoute === 'free' ? open <= 2 : plan.lockWhen !== 'never' || minFree <= 2;
  const countAtEnd = (!standard || !!target || !!state.race) && mayRunOut;
  function canWin(player: Player, forced: number | null): boolean {
    let choices = full & ~(owners[0] | owners[1]);
    if (forced !== null) choices &= 1 << forced;
    if (target) {
      if (score[player] < target - 1) return false;
    } else {
      choices = winningCells(masks, owners[player], choices);
    }
    for (; choices; choices &= choices - 1) {
      const b = 31 - Math.clz32(choices & -choices);
      if (winningCells(masks, marks[player * boards + b]!, available[b]!)) return true;
    }
    return false;
  }

  const unowned = full & ~(owners[0] | owners[1]);
  function prior({ board, cell }: Move): number {
    const me = state.current;
    const opp = 1 - me;
    let value = 0;
    if (unowned & (1 << board)) {
      const { starts, slots } = linePeers(grid, cross);
      const base = cross ? 0 : board * width;
      const at = cross ? board * width + cell : cell;
      for (let i = starts[at]!; i < starts[at + 1]!; i += grid.k - 1) {
        let mine = 0;
        let theirs = 0;
        for (let j = i; j < i + grid.k - 1; j++) {
          const mark = state.cells[base + slots[j]!]!;
          if (mark === me + 1) mine++;
          else if (mark) theirs++;
        }
        const left = grid.k - mine - theirs;
        if (!theirs) value += left === 1 ? 1.15 : left === 2 ? 0.26 : 0.16 / (left - 1);
        else if (!mine) value += left === 1 ? 0.57 : left === 2 ? 0.14 : 0.12 / (left - 1);
      }
      if (standard && !target) {
        let lanes = 0;
        for (const line of masks.through[board]!) {
          if (!(startOwners[opp]! & line)) lanes += 1 + sizeOf(startOwners[me]! & line);
          if (!(startOwners[me]! & line)) lanes += 0.6 + sizeOf(startOwners[opp]! & line);
        }
        value *= 0.4 + 0.17 * lanes;
      }
    }
    const to = state.routes[cell]!;
    const mask = startFree[to]! & (board === to ? ~(1 << cell) : -1);
    if (!mask || (board === to && lockLine && newLines(masks, startMarks[me * boards + board]! | (1 << cell), cell))) {
      return value - 0.72;
    }
    if ((unowned & (1 << to)) && winningCells(masks, startMarks[opp * boards + to]!, mask)) value -= 1.06;
    return value;
  }

  return {
    scoring: !standard,
    canEndInTwo: countAtEnd || standard && (canWin(state.current, state.nextBoard) || canWin(other(state.current), null)),
    prior: grid.k >= 4 || width > (cross ? 9 : 16) ? prior : undefined,
    runWith, expand: simulate,
  };
}
