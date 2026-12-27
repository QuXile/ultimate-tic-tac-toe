import { atLiveEnd, describeMove, formatElapsedExact, noteKeyAfter, seatsAt, type Option, type Player, type Seat } from '@uttt/core';
import { NO_TIME_TEXT } from './clock';
import { ctxOf, hollowAt, type Snap } from './snap';

interface HistoryRow {
  readonly step: number;
  readonly move: string;
  readonly text: string;
  readonly short: string;
  readonly player: Player;
  readonly manual: boolean;
  readonly thinkingMs: number | null;
  readonly note: string;
  readonly timeTitle: string;
  readonly onCursor: boolean;
  readonly ahead: boolean;
  readonly hollow: boolean;
}

const history = new WeakMap<Option, HistoryRow>();

export function historyRows(snap: Snap): readonly HistoryRow[] {
  const ctx = ctxOf(snap);
  const { cursor, notes } = snap.archive;
  let noteKey = '';
  return ctx.path.map(({ level, option, key, move, player }) => {
    const step = level + 1;
    const onCursor = step === cursor;
    const ahead = step > cursor;
    const hollow = hollowAt(ctx, level);
    if (notes) noteKey = noteKeyAfter(noteKey, key);
    const note = notes?.[noteKey] ?? '';
    const old = history.get(option);
    if (old?.step === step && old.onCursor === onCursor && old.ahead === ahead &&
        old.hollow === hollow && old.note === note) return old;

    const manual = !hollow && option.seats[player].kind === 'human' && option.thinkingMs == null;
    const row = {
      step, move: key, player, onCursor, ahead, hollow, note, manual,
      text: old?.text ?? describeMove(move),
      short: old?.short ?? `${move.board + 1}宫${move.cell + 1}格`,
      thinkingMs: option.thinkingMs ?? null,
      timeTitle: manual ? '人类落子，未计时' : old?.timeTitle ?? (option.thinkingMs == null ? NO_TIME_TEXT : formatElapsedExact(option.thinkingMs)),
    };
    history.set(option, row);
    return row;
  });
}

interface SeatRow {
  readonly player: Player;
  readonly seat: Seat;
  readonly current: boolean;
  readonly hands: number;
}

export function seatRows(snap: Snap): readonly SeatRow[] {
  const archive = snap.archive;
  const seats = seatsAt(archive, archive.cursor);

  return ([0, 1] as const).map(player => ({
    player,
    seat: seats[player],
    current: snap.current === player,
    hands: snap.branchHands[player],
  }));
}

export function seatsEditable(snap: Snap): boolean {
  return !snap.reviewing && atLiveEnd(snap.archive);
}
