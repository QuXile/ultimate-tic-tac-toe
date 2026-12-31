import {
  branchPath,
  cellIndex,
  decodeMove,
  isTrial,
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

export interface Snap extends Omit<Snapshot<unknown>, 'display'> {
  readonly displayOutcome: Snapshot<unknown>['outcome'];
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
  readonly level: number;
  readonly option: Option;
  readonly key: string;
  readonly move: Move;
  readonly player: Player;
}

export interface Ctx {
  readonly snap: Snap;
  readonly branchLength: number;
  readonly trial: boolean;
  readonly forkAt: number;
  readonly blocked: ReturnType<typeof blockedIn>;
  readonly legalAt: Readonly<Uint8Array>;
  readonly selectable: ReadonlySet<number>;
  readonly path: readonly PathStep[];
  readonly placedAt: readonly (number | undefined)[];
}

type Timeline = Pick<Ctx, 'path' | 'placedAt'> & { branch: string; cells: number };
const timelines = new WeakMap<Archive['levels'], Timeline>();

function timeline(archive: Archive, grid: Grid): Timeline {
  const { levels, branch } = archive;
  const old = timelines.get(levels);
  if (old?.branch === branch && old.cells === grid.cells) return old;
  const placedAt = new Array<number | undefined>(grid.boards * grid.cells);
  const picks = branchPath(archive);
  const path = picks.map((pick, level) => {
    const option = levels[level]!.options[pick]!;
    const move = decodeMove(option.move);
    placedAt[cellIndex(grid, move.board, move.cell)] = level;
    return { level, option, move, key: option.move, player: option.player };
  });
  const result = { branch, cells: grid.cells, path, placedAt };
  timelines.set(levels, result);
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

  const { path, placedAt } = timeline(archive, grid);
  return {
    snap,
    branchLength: path.length,
    trial,
    forkAt: forkAtOf(archive),
    blocked: blockedIn(snap, trial),
    legalAt,
    selectable: new Set(snap.view.selectable),
    path,
    placedAt,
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
      const level = ctx.placedAt[index];
      // 分析时光标在实着前一手，后续浅色落子从实着之后开始，黄框内始终留空。
      const visible = level !== undefined && (level < archive.cursor || showAhead && level >= highlight);
      const available = !!ctx.legalAt[index];
      out[index] = {
        board, cell, index,
        player: visible ? ctx.path[level]!.player : null,
        step: visible ? level + 1 : null,
        hollow: visible && hollowAt(ctx, level),
        ahead: visible && level >= archive.cursor,
        last: level === highlight - 1,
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
