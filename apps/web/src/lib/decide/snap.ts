import {
  branchOptions,
  cellIndex,
  decodeMove,
  isTrial,
  noteKeyAfter,
  previewPosition,
  ruleById,
  type Archive,
  type BoardBan,
  type Grid,
  type Move,
  type Option,
  type Snapshot,
  type Player,
} from '@uttt/core';

import { forkAtOf } from './clock';
import { blockedIn, reasonIn } from './gate';

export interface Snap extends Omit<Snapshot, 'display'> {
  readonly displayOutcome: Snapshot['outcome'];
  readonly showAhead: boolean;
}

export interface CellView {
  readonly board: number;
  readonly cell: number;
  readonly index: number;
  readonly player: Player | null;
  readonly step: number | null;
  readonly hollow: boolean;
  readonly ahead: boolean;
  readonly last: boolean;
  readonly legal: boolean;
  readonly available: boolean;
}

interface BoardView {
  readonly board: number;
  readonly owner: Player | null;
  readonly ban: BoardBan;
  readonly playable: boolean;
}

interface PathStep {
  readonly option: Option;
  readonly move: Move;
  readonly id: number;
}

export interface Ctx {
  readonly snap: Snap;
  readonly trial: boolean;
  readonly forkAt: number;
  readonly blocked: ReturnType<typeof blockedIn>;
  readonly legalAt: Readonly<Uint8Array>;
  readonly selectable: ReadonlySet<number>;
  readonly path: readonly PathStep[];
  readonly stepAt: Readonly<Uint16Array>;
  readonly prefixes: readonly string[];
}

type Timeline = Pick<Ctx, 'path' | 'stepAt' | 'prefixes'> & { cells: number };
const timelines = new WeakMap<readonly Option[], Timeline>();

function timeline(archive: Archive, grid: Grid): Timeline {
  const options = branchOptions(archive);
  const old = timelines.get(options);
  if (old?.cells === grid.cells) return old;
  const stepAt = new Uint16Array(grid.boards * grid.cells);
  // prefixes[n] 表示落完第 n 手的完整路径，是这手的备注键，也是下一手的分析键。
  const prefixes = [''];
  const path = options.map((option, level) => {
    const move = decodeMove(option.move);
    const id = cellIndex(grid, move.board, move.cell);
    stepAt[id] = level + 1;
    prefixes.push(noteKeyAfter(prefixes[level]!, option.move));
    return { option, move, id };
  });
  const result = { cells: grid.cells, path, stepAt, prefixes };
  timelines.set(options, result);
  return result;
}

const CTX = new WeakMap<Snap, Ctx>();

export function ctxOf(snap: Snap): Ctx {
  const cached = CTX.get(snap);
  if (cached !== undefined) return cached;

  const built = context(snap);
  CTX.set(snap, built);
  return built;
}

function context(snap: Snap): Ctx {
  const { archive, grid } = snap;
  const trial = isTrial(archive);
  const size = grid.boards * grid.cells;
  const legalAt = new Uint8Array(size);
  for (const move of snap.legal) legalAt[cellIndex(grid, move.board, move.cell)] = 1;

  const { path, stepAt, prefixes } = timeline(archive, grid);
  return {
    snap,
    trial,
    forkAt: forkAtOf(archive),
    blocked: blockedIn(snap, trial),
    legalAt,
    selectable: new Set(snap.view.selectable),
    path,
    stepAt,
    prefixes,
  };
}

export function hollowAt(ctx: Ctx, level: number): boolean {
  return ctx.trial && level >= ctx.forkAt;
}

export function boardCells(snap: Snap, allowInput = true, highlight = snap.archive.cursor): readonly CellView[] {
  const ctx = ctxOf(snap);
  const { grid, archive, showAhead } = snap;
  const canPlay = allowInput && !ctx.blocked;
  const out = new Array<CellView>(grid.boards * grid.cells);
  let index = 0;
  for (let board = 0; board < grid.boards; board++) {
    for (let cell = 0; cell < grid.cells; cell++, index++) {
      const step = ctx.stepAt[index]!;
      // 分析时光标在实着前一手，后续浅色落子从实着之后开始，黄框内始终留空。
      const visible = step > 0 && (step <= archive.cursor || showAhead && step > highlight);
      const available = !!ctx.legalAt[index];
      out[index] = {
        board, cell, index,
        player: visible ? ctx.path[step - 1]!.option.player : null,
        step: visible ? step : null,
        hollow: visible && hollowAt(ctx, step - 1),
        ahead: visible && step > archive.cursor,
        last: step > 0 && step === highlight,
        available, legal: canPlay && available,
      };
    }
  }
  return out;
}

export function boardsOf(snap: Snap): readonly BoardView[] {
  const { selectable } = ctxOf(snap);
  const out: BoardView[] = [];
  for (let board = 0; board < snap.grid.boards; board++) {
    out.push({
      board,
      owner: snap.view.boardOwners[board]!,
      ban: snap.view.boardBan[board]!,
      playable: selectable.has(board),
    });
  }
  return out;
}

// 棋谱预览显示落子后，分析显示落子前。黄框始终指向所选的那一手，两个视图都不改实战光标。
export function boardAt(base: Snap, step: number, mode: 'preview' | 'analysis') {
  const before = mode === 'analysis';
  const position = previewPosition(ruleById(base.archive.config.ruleId), base.archive, before ? Math.max(0, step - 1) : step);
  const snap: Snap = {
    ...base,
    archive: position.archive,
    current: position.current,
    view: position.view,
    legal: position.legal,
    displayOutcome: position.outcome,
  };
  return {
    step,
    trial: isTrial(snap.archive),
    current: snap.current,
    view: snap.view,
    cells: boardCells(snap, false, step),
    boards: boardsOf(snap),
  };
}

export function reasonFor(snap: Snap, board: number, cell: number): ReturnType<typeof reasonIn> {
  return reasonIn(ctxOf(snap), board, cell);
}
