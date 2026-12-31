import type { ModelSet } from '../models/catalog';
import { ROOT_BRANCH, branchLength, descendantsOf, isTrial, isTrialName, saveArchive, unpack, type Archive, type Player, type RoomOptions, type Seat, type Seats, type SavedGame, type SessionProgress, type Settings } from '@uttt/core';

export const ROOM_PATH = '/room/v2';
export const HOST = 1;
export const MAX_MEMBERS = 64;
export const MAX_NAME = 12;
export const REQUEST_MS = 45_000;
export const PLAYERS = [0, 1] as const;
export const PRIVATE_IP = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/;
export const MESSAGE_LIMIT = 300;
export const HISTORY_LIMIT = 100;
export const MAX_MICS = 8;
export const AUDIO_RATE = 16_000;
export const AUDIO_SAMPLES = 640;
export const AUDIO_BYTES = 4 + AUDIO_SAMPLES * 2;

export interface ChatLine {
  id: number;
  from: number;
  name: string;
  player: Player | null;
  at: number;
  text: string;
}

export type VoiceMode = 'off' | 'listen' | 'speak';
export type VoicePeer = { id: number; mic: boolean };
export type TalkAction = { type: 'say'; text: string } | { type: 'voice'; mode: VoiceMode };
export type TalkEvent =
  | { type: 'history'; lines: ChatLine[] }
  | { type: 'line'; line: ChatLine }
  | { type: 'people'; peers: VoicePeer[] }
  | { type: 'silenced' }
  | { type: 'error'; source: 'say' | 'voice'; message: string };

export interface LanAdapter {
  name: string;
  ip: string;
  kind: string;
  profile?: string;
}

export interface LanLink {
  url: string;
  adapter?: LanAdapter;
}

export interface LanStatus {
  adapters: LanAdapter[];
  link: LanLink | null;
  https: boolean;
}

export interface Setup {
  archive: SavedGame;
  keepAI: boolean;
  options: RoomOptions;
  started: boolean;
}

export interface Ticket {
  code: string;
  token: string;
  id: number;
}

export interface Member {
  id: number;
  name: string;
  away: boolean;
}

export type Places = readonly [number | null, number | null];

export type HistoryCommand =
  | { action: 'undo'; branch: string; to: number }
  | { action: 'fork'; branch: string; at: number; trial: boolean }
  | { action: 'forkMove'; branch: string; at: number; board: number; cell: number }
  | { action: 'trialMove'; branch: string; at: number; board: number; cell: number }
  | { action: 'switch'; branch: string }
  | { action: 'delete'; branch: string };

export function historyDecision(source: RoomView | Archive, from: number, edit: HistoryCommand) {
  const view = 'game' in source ? source : null;
  const archive = 'game' in source ? source.game.archive : source;
  const { branch, action } = edit;
  const live = branch === archive.branch;
  const host = !view || from === HOST;
  if (!host && !view.places.includes(from)) return '观战时只能查看棋谱。';
  if (!archive.branches.some(item => item.name === branch)) return '这条分支已不存在。';
  if (view?.requests.some(r => r.action !== 'sit')) return '请先处理已有的对局请求。';

  const voters = view ? gameVoters(view.places, from) : [];
  if (action === 'undo') {
    if (!live && !host) return '只有房主可以修改其他分支。';
    if (archive.trialOrigin?.branch === branch) return '请先退出推演，再撤销实战落子。';
    if (live && !isTrial(archive) && view?.options.allowUndo === false) return '房主已关闭悔棋。';
    if (!Number.isInteger(edit.to) || edit.to < 0 || edit.to >= branchLength(archive, branch)) return '撤销位置无效。';
    return { voters: live ? voters : [], live };
  }
  if (action === 'delete') {
    if (branch === ROOT_BRANCH) return '主分支不能删除。';
    if (live && isTrial(archive)) return { voters: host ? [] : [HOST], live };
    if (!host) return '只有房主可以删除分支。';
    const removed = descendantsOf(archive, branch);
    const affectsLive = removed.includes(archive.branch);
    if (isTrial(archive) && (affectsLive || removed.includes(archive.trialOrigin?.branch ?? ''))) {
      return '请先退出推演，再删除实战或来源分支。';
    }
    return { voters: affectsLive ? voters : [], live: affectsLive };
  }

  if (isTrial(archive)) return '请先退出当前推演。';
  if (!host && !view.options.allowBranches) return '房主已关闭分支和推演申请。';
  if (action === 'fork' || action === 'forkMove' || action === 'trialMove') {
    if (isTrialName(branch)) return '推演中不能新建分支。';
    const length = branchLength(archive, branch);
    if (!Number.isInteger(edit.at) || edit.at < 0 || edit.at > length) return '分支位置无效。';
    if (action !== 'fork') {
      if (view?.game.run === 'idle' || (live && edit.at === length)) return '请先回看到可新建分支的位置。';
    } else {
      if (typeof edit.trial !== 'boolean') return '分支类型无效。';
      if (edit.trial && view?.game.run === 'idle') return '开局后可进入推演。';
    }
  } else if (live) return '已在这条分支对局。';
  if (!host && !voters.includes(HOST)) voters.push(HOST);
  return { voters, live: true };
}

type Substitute = { action: 'substitute'; board: number; cell: number; fork: boolean };

export type RequestKind =
  | Substitute
  | HistoryCommand
  | { action: 'swap' }
  | { action: 'sit'; player: Player; member: number };

export type Proposal = RequestKind & {
  id: number;
  from: number;
  voters: number[];
  approved: number[];
  expires: number;
};

export interface RoomView {
  code: string;
  version: number;
  revision: number;
  round: number;
  open: boolean;
  members: Member[];
  places: Places;
  models: ModelSet;
  options: RoomOptions;
  requests: Proposal[];
  game: SessionProgress;
}

export function positionOf(places: Places, id: number): Player | null {
  return places[0] === id ? 0 : places[1] === id ? 1 : null;
}

export function hostPlace(seats: Seats, keepAI: boolean): Player | null {
  if (seats[0].kind === 'human') return 0;
  if (seats[1].kind === 'human') return 1;
  return keepAI ? null : 0;
}

export function guestMayPause(options: RoomOptions, game: SessionProgress): boolean {
  return options.guestPause && game.run !== 'idle' && !game.outcome && !game.error;
}

export function emptyPlaces(seats: Seats, places: Places): Player[] {
  return PLAYERS.filter(p => seats[p].kind === 'human' && places[p] === null);
}

export function gameVoters(places: Places, from: number): number[] {
  return [...new Set(places.map(id => id ?? HOST))].filter(id => id !== from);
}

export function packRoom({ game, ...state }: RoomView, knownRevision?: number) {
  return { ...state, sentAt: Date.now(), game: knownRevision === state.revision ? undefined : { ...game, archive: saveArchive(game.archive) } };
}

export type RoomPacket = ReturnType<typeof packRoom>;

export function unpackRoom({ game, sentAt, requests, ...state }: RoomPacket, previous?: RoomView | null): RoomView {
  const offset = Date.now() - sentAt;
  return {
    ...state,
    requests: requests.map(r => ({ ...r, expires: r.expires + offset })),
    game: game ? { ...game, archive: unpack(game.archive) } : previous!.game,
  };
}

export type GameCommand =
  | Substitute
  | { action: 'start' | 'pause' | 'again' }
  | { action: 'options'; options: RoomOptions }
  | { action: 'swap' }
  | HistoryCommand
  | { action: 'seat'; player: Player; seat: Seat; replace?: number }
  | { action: 'note'; branch: string; step: number; text: string }
  | { action: 'move'; board: number; cell: number; from?: 'idle' | 'paused' };

export type Command =
  | GameCommand
  | { action: 'reset'; rules?: { ruleId: string; settings: Settings } }
  | { action: 'load'; archive: SavedGame }
  | { action: 'gate'; open: boolean }
  | { action: 'rename'; name: string }
  | { action: 'kick'; member: number; close: boolean }
  | { action: 'stand'; member: number }
  | { action: 'sit'; player: Player; member: number }
  | { action: 'reply'; id: number; accept: boolean };
