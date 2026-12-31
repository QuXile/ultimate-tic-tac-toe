import {
  atBranchEnd,
  branchLength,
  formatElapsed,
  formatElapsedExact,
  forkPoint,
  isTrial,
  type Archive,
  type RunMode,
  type SessionProgress,
} from '@uttt/core';
import type { Snap } from './snap';

export function forkAtOf(archive: Archive): number {
  return isTrial(archive) ? forkPoint(archive) : branchLength(archive);
}

export function notStarted(run: RunMode): boolean {
  return run === 'idle';
}

interface ClockView {
  readonly text: string;
  readonly title: string;
}

export const NO_TIME_TEXT = '这一步没有用时记录。';

export function liveClockRuns(live: SessionProgress): boolean {
  if (isTrial(live.archive) || live.staged || live.outcome !== null) return false;
  return live.thinking || live.run === 'playing';
}

export function clockRuns(snap: Snap): boolean {
  return !snap.reviewing && atBranchEnd(snap.archive) && liveClockRuns(snap);
}

export function clockView(snap: Snap): ClockView {
  if (notStarted(snap.run)) {
    return { text: '—', title: '对局未开始，没有用时。' };
  }

  if (snap.reviewing || isTrial(snap.archive) || !atBranchEnd(snap.archive)) {
    const ms = snap.stepThinkingMs;
    return ms === null
      ? { text: '—', title: NO_TIME_TEXT }
      : { text: formatElapsed(ms), title: formatElapsedExact(ms) };
  }

  if (snap.outcome !== null) {
    return { text: '—', title: '本局已结束，没有用时。' };
  }

  return {
    text: formatElapsed(snap.clockMs),
    title: '本回合已用时间。',
  };
}

type ProgressKind = 'real-shown' | 'real-hidden' | 'spec-shown' | 'spec-hidden';

interface ProgressSegment {
  readonly kind: ProgressKind;
  readonly share: number;
}

interface Progress {
  readonly max: number;
  readonly cursor: number;
  readonly segments: readonly ProgressSegment[];
}

export function progress(snap: Snap, cursor = snap.archive.cursor): Progress {
  const { archive } = snap;
  const max = branchLength(archive);
  const forkAt = forkAtOf(archive);

  const realShown = Math.min(cursor, forkAt);
  const realHidden = Math.max(0, forkAt - realShown);
  const specShown = Math.max(0, cursor - forkAt);
  const specLen = Math.max(0, max - forkAt);

  const segments: ProgressSegment[] = [];
  const push = (kind: ProgressKind, n: number): void => {
    if (n > 0 && max > 0) segments.push({ kind, share: n / max });
  };
  push('real-shown', realShown);
  push('real-hidden', realHidden);
  push('spec-shown', specShown);
  push('spec-hidden', specLen - specShown);

  return { max, cursor, segments };
}
