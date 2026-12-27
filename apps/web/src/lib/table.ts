import {
  atBranchEnd, branchLength, outcomeAt, ruleById, snapshotOf, STORAGE_PREFIX,
  type Archive, type SessionProgress, type RuleInfo, type Position, type Snapshot,
} from '@uttt/core';

export interface TableFrame {
  readonly live: Archive;
  readonly base: Snapshot<Position>;
  readonly displayOutcome: Snapshot<Position>['outcome'];
  readonly info: RuleInfo | null;
}

export function tableFrame(game: SessionProgress, cursor: number | null = null, branch: string | null = null): TableFrame {
  const live = game.archive;
  const rule = ruleById(live.config.ruleId);
  const other = branch && branch !== live.branch;
  const archive = other ? { ...live, branch, cursor: branchLength(live, branch) } : live;
  const snap = snapshotOf(rule, other ? { ...game, archive, thinking: false, staged: false } : game, cursor);
  const base = other ? { ...snap, reviewing: true, clockMs: snap.stepThinkingMs ?? 0 } : snap;
  const displayOutcome = !other && atBranchEnd(base.archive) ? game.outcome
    : outcomeAt(rule, base.archive, base.grid, base.display, base.archive.cursor);
  return { live, base, displayOutcome, info: rule.info?.(base.display, base.grid, displayOutcome) ?? null };
}

export function sameRound(code: string, round: number, activeId: string | null): boolean {
  if (activeId === null) return false;
  try { return sessionStorage.getItem(STORAGE_PREFIX + 'round:' + code) === JSON.stringify([round, activeId]); }
  catch { return false; }
}

export function rememberRound(code: string, round: number, activeId: string | null): void {
  try {
    const key = STORAGE_PREFIX + 'round:' + code;
    if (activeId === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify([round, activeId]));
  } catch { /* 无法恢复时宁可另存一行。 */ }
}
