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
}

export function blockedIn(snap: Snap, trial: boolean): Reason | null {
  const { archive } = snap;
  if (snap.displayOutcome !== null) {
    return { kind: 'over', message: '本局已结束。' };
  }
  if (snap.reviewing || !atBranchEnd(archive)) {
    return trial ? { kind: 'reviewing', message: '请回到推演末尾试走。' } : null;
  }
  if (!trial && archive.config.seats[snap.current].kind === 'ai') {
    return snap.run === 'idle' ? { kind: 'idle', message: 'AI 先手，开局后可代下。' } : null;
  }
  return snap.error === null ? null : { kind: 'stopped', message: '对局中断，请先重试。' };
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
  const step = ctx.stepAt[index]!;
  if (step > 0 && step <= snap.archive.cursor) {
    return { kind: 'occupied', message: '此格已有棋子。' };
  }
  const ban = snap.view.boardBan[board]!;
  if (ban === 'both' || ban === 'full' || ban === snap.current) {
    return { kind: 'board-restricted', message: `第 ${board + 1} 宫${banLabel(ban)}。` };
  }

  if (ctx.blocked !== null) return ctx.blocked;

  if (!snap.archive.cursor && snap.legal.length && !ctx.legalAt[index]) {
    return { kind: 'illegal', message: '首步请落在圆点处。' };
  }
  if (!ctx.selectable.has(board)) {
    return { kind: 'not-routed', message: '只能落在高亮的宫。' };
  }
  if (!ctx.legalAt[index]) {
    return snap.legal.length === 0
      ? { kind: 'stuck', message: '无处可落子。' }
      : { kind: 'illegal', message: '这一步不能落子。' };
  }
  return { kind: 'ok', message: '' };
}
