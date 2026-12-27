import { asBoardId, asCellId, atBranchEnd, cellIndex, type BoardBan } from '@uttt/core';
import { playerName } from '../settings/format';
import type { Ctx, Snap } from './snap';

type ReasonKind =
  | 'ok'
  | 'out-of-grid'
  | 'occupied'
  | 'board-restricted'
  | 'over'
  | 'reviewing'
  | 'idle'
  | 'stuck'
  | 'not-routed'
  | 'illegal'
  | 'stopped';

interface Reason {
  readonly kind: ReasonKind;
  readonly message: string;
  readonly detail?: string;
}

const STOPPED_TEXT = '对局中断。可按「继续」重试或更换棋手。';

export function blockedIn(snap: Snap, trial: boolean): Reason | null {
  const { archive } = snap;
  if (snap.displayOutcome !== null) {
    return { kind: 'over', message: '本局已结束，可在棋谱中回看。' };
  }
  if (snap.reviewing || !atBranchEnd(archive)) {
    return trial ? { kind: 'reviewing', message: '不能在推演中再建分支。请回到推演末尾继续试走。' } : null;
  }
  if (!trial && archive.config.seats[snap.current].kind === 'ai') {
    return snap.run === 'idle' ? { kind: 'idle', message: '首手由 AI 执子，开局后可替它落子。' } : null;
  }
  return snap.error === null ? null : { kind: 'stopped', message: STOPPED_TEXT, detail: snap.error };
}

export function banLabel(ban: BoardBan) {
  if (ban === null) return '';
  if (ban === 'full') return '已满';
  return (ban === 'both' ? '双方' : playerName(ban)) + '不得落子';
}

export function reasonIn(ctx: Ctx, board: number, cell: number): Reason {
  const { snap } = ctx;
  const { grid } = snap;

  if (
    !Number.isInteger(board) ||
    !Number.isInteger(cell) ||
    board < 0 ||
    board >= grid.boards ||
    cell < 0 ||
    cell >= grid.cells
  ) {
    return { kind: 'out-of-grid', message: '只能落在高亮的宫。' };
  }

  const index = cellIndex(grid, asBoardId(board), asCellId(cell));
  const level = ctx.placedAt[index];
  if (level !== undefined && level < snap.archive.cursor) {
    return { kind: 'occupied', message: '这一格已有棋子。' };
  }
  const ban = snap.view.boardBan[board]!;
  if (ban === 'both' || ban === 'full' || ban === snap.current) {
    return { kind: 'board-restricted', message: `第 ${board + 1} 宫${banLabel(ban)}。` };
  }

  if (ctx.blocked !== null) return ctx.blocked;

  if (!snap.archive.cursor && snap.legal.length && !ctx.legalAt[index]) {
    return { kind: 'illegal', message: `首步只能落在有圆点的 ${snap.legal.length} 个格子中。` };
  }
  if (!ctx.selectable.has(board)) {
    return { kind: 'not-routed', message: '只能落在高亮的宫。' };
  }
  if (!ctx.legalAt[index]) {
    return snap.legal.length === 0
      ? { kind: 'stuck', message: '没有可以落子的格子。' }
      : { kind: 'illegal', message: '这一步不能落子。' };
  }
  return { kind: 'ok', message: '' };
}
