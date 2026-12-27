import {
  branchPath,
  cellIndex,
  decodeMove,
  isTrial,
  type Archive,
  type BoardBan,
  type Grid,
  type Move,
  type Option,
  type Snapshot,
  type Player,
  type WinRateEstimate,
} from '@uttt/core';

import type { Calibration } from '../ai/calibration';
import { forkAtOf } from './clock';
import { blockedIn, reasonIn } from './gate';

export interface Snap extends Omit<Snapshot<unknown>, 'display'> {
  readonly displayOutcome: Snapshot<unknown>['outcome'];
  readonly rates: readonly (WinRateEstimate | undefined)[];
  readonly rateWall: readonly (number | undefined)[];
  readonly ratesHidden: WinRateHidden;
  readonly calibration: Calibration;
  readonly showAhead: boolean;
}

export type WinRateHidden = null | 'idle' | 'trial';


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

export function boardCells(snap: Snap, allowInput = true): readonly CellView[] {
  const ctx = ctxOf(snap);
  const { grid, archive, showAhead } = snap;
  const canPlay = allowInput && !ctx.blocked;
  const out = new Array<CellView>(grid.boards * grid.cells);
  let index = 0;
  for (let board = 0; board < grid.boards; board++) {
    for (let cell = 0; cell < grid.cells; cell++, index++) {
      const level = ctx.placedAt[index];
      const visible = level !== undefined && (showAhead || level < archive.cursor);
      const available = !!ctx.legalAt[index];
      out[index] = {
        board, cell, index,
        player: visible ? ctx.path[level]!.player : null,
        step: visible ? level + 1 : null,
        hollow: visible && hollowAt(ctx, level),
        ahead: visible && level >= archive.cursor,
        last: visible && level === archive.cursor - 1,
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

export function reasonFor(snap: Snap, board: number, cell: number): ReturnType<typeof reasonIn> {
  return reasonIn(ctxOf(snap), board, cell);
}
