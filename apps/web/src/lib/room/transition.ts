import { branchEndPosition, gameRule, type Archive, type MatchConfig, type Seat, type Seats, type SessionProgress } from '@uttt/core';
import { isLocalModel } from '../../../models/local';
import { HOST, type RoomView } from '../../../lan/protocol';
import { followReview, LIVE_VIEW } from '../decide/review';

type Review = typeof LIVE_VIEW;

export function roomSeats(seats: Seats): Seats {
  const shared = (s: Seat): Seat => s.kind === 'ai' && s.aiId === 'gnn' && isLocalModel(String(s.settings['model']))
    ? { kind: 'human' } : s;
  const [a, b] = seats;
  const x = shared(a), o = shared(b);
  return x === a && o === b ? seats : [x, o];
}

// 格式 2 会让历史落子引用当前座位。先换掉本地模型再编码，避免把历史 AI 落子一并改成人类。
export function sharedArchive(archive: Archive): Archive {
  const { config } = archive;
  const seats = roomSeats(config.seats);
  if (seats === config.seats) return archive;
  const player = gameRule.current(branchEndPosition(gameRule, archive, gameRule.grid(config.settings)));
  return {
    ...archive, config: { ...config, seats },
    turnElapsedMs: seats[player] === config.seats[player] ? archive.turnElapsedMs : 0,
  };
}

export type PrivateStart =
  | { source: 'new'; config: MatchConfig }
  | { source: 'save'; archive: Archive; id: string }
  | { source: 'host'; game: SessionProgress; review: Review; id: string | null };

// 读档始终暂停。房主结束共享时保留回看位置，未开局仍保持未开局。
export function privateRound(start: PrivateStart) {
  if (start.source === 'new') {
    return { config: start.config, archive: undefined, started: false, id: null, review: LIVE_VIEW };
  }
  if (start.source === 'save') {
    return { config: start.archive.config, archive: start.archive, started: true, id: start.id, review: LIVE_VIEW };
  }
  const { archive, run } = start.game;
  const { branch, cursor } = start.review;
  return {
    config: archive.config, archive: branch || cursor === null ? archive : { ...archive, cursor },
    started: run !== 'idle', id: start.id, review: branch ? start.review : LIVE_VIEW,
  };
}

export function roomTransition(view: RoomView, previous: RoomView | null, id: number, restored: boolean, review: Review) {
  const first = !previous;
  const host = id === HOST;
  const reset = first || previous.round !== view.round;
  const track = reset ? (first && host && !restored ? review : LIVE_VIEW)
    : followReview(review, previous.game.archive, view.game.archive, {
      id, mayPropose: host || view.places.includes(id), requests: previous.requests,
    });
  return {
    first, reset, review: track,
    clearPreview: reset || previous.game.archive.branch !== view.game.archive.branch,
    persist: host && (reset || previous.game.archive !== view.game.archive || previous.game.run === 'idle' && view.game.run !== 'idle'),
    saveSeats: host && !first && (!reset || view.game.run === 'playing') &&
      previous.game.archive.config.seats !== view.game.archive.config.seats,
  };
}
