import { branchLength, branchPath, decodeMove, describeMove, isTrialName, optionOn, type Archive } from '@uttt/core';
import type { Proposal } from '../../../lan/protocol';

interface Review {
  readonly branch: string | null;
  readonly cursor: number | null;
}

export const LIVE_VIEW: Review = { branch: null, cursor: null };

// 只在分歧的第一手提供对照。不同节点可能来自相同走法，不能只看层表序号或 forkAt。
export function alternativeBranches(archive: Archive, step: number) {
  const alternatives: { name: string; move: string }[] = [];
  const at = step - 1;
  const level = archive.levels[at];
  if (!level || level.options.length < 2) return alternatives;
  const current = branchPath(archive), played = optionOn(archive, archive.branch, at);
  if (!played) return alternatives;
  for (const { name } of archive.branches) {
    if (name === archive.branch || isTrialName(name)) continue;
    const option = optionOn(archive, name, at);
    if (!option || option.move === played.move) continue;
    const path = branchPath(archive, name);
    let i = 0;
    for (; i < at; i++) {
      if (current[i] !== path[i] && archive.levels[i]!.options[current[i]!]!.move !== archive.levels[i]!.options[path[i]!]!.move) break;
    }
    if (i === at) alternatives.push({ name, move: describeMove(decodeMove(option.move)) });
  }
  return alternatives;
}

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
