import { atBranchEnd, isTrial, seatsAt, type Player, type Seat } from '@uttt/core';
import { notStarted } from './clock';
import { boardName, playerName } from '../settings/format';
import type { Snap } from './snap';

type PrimaryKind = 'start' | 'pause' | 'resume' | 'restart';

interface PrimaryAction {
  readonly kind: PrimaryKind;
  readonly label: string;
}

type Phase = 'preview' | 'playing' | 'paused' | 'review' | 'trial' | 'over' | 'stopped';

interface StatusLine {
  readonly phase: Phase;
  readonly headline: string;
  readonly headlineSuffix: string;
  readonly player: Player | null;
  readonly placement: string;
  readonly placementTitle: string;
  readonly speech: string;
  readonly stage: string;
  readonly blocked: string | null;
}

export function currentSeat(snap: Snap): Seat | undefined {
  return seatsAt(snap.archive, snap.archive.cursor)[snap.current];
}

function stoppedSpeech(reason: string | null): string {
  return `对局中断。${(reason ?? '未知原因').replace(/。+$/u, '')}。请确认进度已保存，再刷新页面重试。`;
}

export function primaryAction(snap: Snap): PrimaryAction {
  if (snap.error !== null || snap.outcome !== null) return { kind: 'restart', label: '重新开始' };
  if (snap.run === 'playing') return { kind: 'pause', label: '暂停' };
  if (notStarted(snap.run)) return { kind: 'start', label: '开始' };
  return { kind: 'resume', label: '继续' };
}

export function statusLine(snap: Snap): StatusLine {
  const review = snap.reviewing;
  const spec = isTrial(snap.archive);

  const midReview = review || !atBranchEnd(snap.archive);

  const phase: Phase =
    snap.error !== null
      ? 'stopped'
      : snap.outcome !== null
        ? 'over'
        : spec
          ? 'trial'
          : review
            ? 'review'
            : notStarted(snap.run)
              ? 'preview'
              : snap.run === 'playing'
                ? 'playing'
                : 'paused';

  const selectable = snap.view.selectable;
  const placement =
    selectable.length === 0
      ? ''
      : selectable.length === 1
        ? `在第 ${selectable[0]! + 1} 宫落子`
        : selectable.length === snap.grid.boards ? '可选任意宫' : `可选 ${selectable.length} 个宫`;

  const stage =
    phase === 'stopped' || snap.outcome?.kind === 'aborted' ? '已中止'
    : phase === 'over' ? '已结束'
    : phase === 'preview' ? '未开始'
    : snap.run === 'playing' ? '进行中' : '已暂停';

  if (phase === 'stopped') {
    return {
      phase,
      headline: '对局中断',
      player: null,
      headlineSuffix: '',
      placement: '',
      placementTitle: '',
      speech: stoppedSpeech(snap.error),
      stage,
      blocked: snap.error ?? '未知原因',
    };
  }

  const outcome = snap.displayOutcome;
  if (outcome !== null) {
    const win = outcome.kind === 'win';
    return {
      phase,
      headline: win ? '' : outcome.kind === 'draw' ? '和棋' : `已中止 · ${outcome.reason}`,
      player: win ? outcome.winner : null,
      headlineSuffix: win ? '胜' : '',
      placement: '',
      placementTitle: '',
      speech: win
        ? `${playerName(outcome.winner)}胜。`
        : outcome.kind === 'draw'
          ? '和棋。'
          : `对局已中止。${outcome.reason}。`,
      stage,
      blocked: null,
    };
  }

  const seat = currentSeat(snap);

  const seatKind = seat === undefined ? null : seat.kind === 'ai' ? 'ai' : 'human';

  const aiState =
    seatKind !== 'ai' || midReview ? null : snap.thinking ? '思考中' : snap.staged ? '思考完成' : null;
  return {
    phase,
    headline: aiState === null ? '轮到' : '',
    headlineSuffix: aiState === null ? '方' : `方 AI ${aiState}`,
    player: snap.current,
    placement,
    placementTitle: `可选 ${selectable.map((board) => boardName(board)).join('、')}`,
    speech:
      aiState === null
        ? `轮到 ${playerName(snap.current)}${seatKind === null ? '' : `（${seatKind === 'ai' ? 'AI' : '人类'}）`}${placement}。`
        : `${playerName(snap.current)}（AI）${aiState}${placement === '' ? '。' : `，${placement}。`}`,
    stage,
    blocked: null,
  };
}
