import { atLiveEnd, describeMove, formatElapsedExact, noteKeyAfter, seatsAt, type Option, type Player, type Seat } from '@uttt/core';
import { NO_TIME_TEXT } from './clock';
import { rateHiddenAt, winRateView, type WinRateView } from './rate';
import { ctxOf, hollowAt, type Snap } from './snap';

interface HistoryRow {
  readonly step: number;
  readonly move: string;
  readonly text: string;
  readonly player: Player;
  readonly thinkingMs: number | null;
  readonly note: string;
  readonly timeTitle: string;
  readonly rate: WinRateView;
  readonly onCursor: boolean;
  readonly ahead: boolean;
  readonly hollow: boolean;
}

interface RowMemo {
  readonly estimate: Snap['rates'][number];
  readonly wallMs: number | undefined;
  readonly hidden: ReturnType<typeof rateHiddenAt>;
  readonly calibration: Snap['calibration'];
  readonly row: HistoryRow;
}

const history = new WeakMap<Option, RowMemo>();

export function historyRows(snap: Snap): readonly HistoryRow[] {
  const ctx = ctxOf(snap);
  const { calibration } = snap;
  const { cursor, notes } = snap.archive;
  let noteKey = '';
  return ctx.path.map(({ level, option, key, move, player }) => {
    const step = level + 1;
    const onCursor = step === cursor;
    const ahead = step > cursor;
    const hollow = hollowAt(ctx, level);
    const hidden = rateHiddenAt(ctx, level);
    const estimate = snap.rates[step];
    const wallMs = snap.rateWall[step];
    if (notes) noteKey = noteKeyAfter(noteKey, key);
    const note = notes?.[noteKey] ?? '';
    const cached = history.get(option);
    const old = cached?.row;
    const sameRate = cached && cached.row.step === step && cached.estimate === estimate && cached.wallMs === wallMs &&
      cached.hidden === hidden && cached.calibration === calibration;
    if (sameRate && old?.onCursor === onCursor && old.ahead === ahead &&
        old.hollow === hollow && old.note === note) return old;

    const row = {
      step, move: key, player, onCursor, ahead, hollow, note,
      text: old?.text ?? describeMove(move),
      thinkingMs: option.thinkingMs ?? null,
      timeTitle: old?.timeTitle ?? (option.thinkingMs == null ? NO_TIME_TEXT : formatElapsedExact(option.thinkingMs)),
      rate: sameRate ? cached.row.rate : winRateView(snap, step),
    };
    history.set(option, { estimate, wallMs, hidden, calibration, row });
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
