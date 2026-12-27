import { asBoardId, asCellId, atBranchEnd, cellIndex, type BoardBan } from '@uttt/core';
import { playerName } from '../settings/format';
import { currentSeat, primaryAction } from './status';
import type { Ctx, Snap } from './snap';

type ReasonKind =
  | 'ok'
  | 'out-of-grid'
  | 'occupied'
  | 'board-restricted'
  | 'over'
  | 'reviewing'
  | 'idle'
  | 'paused'
  | 'ai-thinking'
  | 'ai-staged'
  | 'ai-turn'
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
  if (snap.error !== null) {
    return { kind: 'stopped', message: STOPPED_TEXT, detail: snap.error };
  }
  if (snap.displayOutcome !== null) {
    return { kind: 'over', message: '本局已结束，可在棋谱中回看。' };
  }

  if (snap.run !== 'playing') {
    const label = primaryAction(snap).label;
    const lead = label === '开始' ? '对局未开始' : label === '重新开始' ? '本局已结束' : '对局已暂停';
    return {
      kind: snap.run === 'idle' ? 'idle' : 'paused',
      message: `${lead}，按「${label}」后落子。`,
    };
  }

  if (snap.reviewing || !atBranchEnd(archive)) {
    return {
      kind: 'reviewing',
      message: trial
        ? `正在回看推演第 ${archive.cursor} 步，回到最新一步后可继续试走。`
        : `正在回看第 ${archive.cursor} 步，回到最新一步后可继续落子。`,
    };
  }

  if (!trial && snap.legal.length > 0) {
    const seat = currentSeat(snap);
    if (seat?.kind === 'ai') {
      if (snap.thinking) return { kind: 'ai-thinking', message: 'AI 思考中，无需操作。' };
      if (snap.staged) return { kind: 'ai-staged', message: 'AI 思考完成，无需操作。' };
      return { kind: 'ai-turn', message: '轮到 AI 落子，无需操作。' };
    }
  }
  return null;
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
