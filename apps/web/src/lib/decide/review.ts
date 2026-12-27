import { branchLength, type Archive } from '@uttt/core';
import type { Proposal } from '../../../lan/protocol';

interface Review {
  readonly branch: string | null;
  readonly cursor: number | null;
}

export const LIVE_VIEW: Review = { branch: null, cursor: null };

export function reviewAt(archive: Archive, branch: string, cursor: number | null): Review {
  return {
    branch: branch === archive.branch ? null : branch,
    cursor: cursor !== null && cursor < branchLength(archive, branch) ? cursor : null,
  };
}

export function followReview(
  review: Review, before: Archive, archive: Archive,
  room?: { id: number; mayPropose: boolean; requests: readonly Proposal[] },
): Review {
  // 私人实战的光标由会话保存。联机时只有正在回看的观众在换线后仍停留在原分支。
  if (!review.branch && (!room || review.cursor === null)) return LIVE_VIEW;
  if (before.branch !== archive.branch && (!room || room.mayPropose)) return LIVE_VIEW;
  const branch = review.branch ?? before.branch;
  if (!archive.branches.some(b => b.name === branch)) return LIVE_VIEW;
  const undone = room?.requests.some(r => r.action === 'undo' && r.from === room.id &&
    r.branch === branch && r.to === branchLength(archive, branch));
  return reviewAt(archive, branch, undone ? null : review.cursor);
}
