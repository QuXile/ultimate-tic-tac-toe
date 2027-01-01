import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { describe, expect, it, vi } from 'vitest';
import {
  Session, asBoardId, asCellId, branchMoves, createArchive,
  matchConfig, presetSettings, roomOptions, saveArchive, gameRule, withDefaults, type AIHost,
} from '@uttt/core';
import { RoomError } from './handoff';
import { config, humanGame, playing, table } from './test/room';
import { AUDIO_BYTES, packRoom, unpackRoom, HOST, type RoomView, type VoiceMode } from './protocol';
import { nextView } from '../src/lib/room/sync';
import { privateRound, roomTransition, sharedArchive } from '../src/lib/room/transition';
import { LIVE_VIEW } from '../src/lib/decide/review';
import { PrivateRoom } from './match';
import { tableFrame } from '../src/lib/table';

const random = { kind: 'ai', aiId: 'random', settings: {} } as const;

function pending(): AIHost {
  return { request: () => ({ result: new Promise<never>(() => {}), cancel() {} }), dispose() {} };
}

function spectatingHost() {
  const { room, act, sit, reply } = table();
  act(HOST, { action: 'stand', member: HOST });
  const x = room.join().id, o = room.join().id;
  sit(x, 0);
  sit(o, 1);
  return { room, act, reply, x, o };
}

describe('多人房间', () => {
  it.each([
    { initial: false, manual: false }, { initial: true, manual: false }, { initial: false, manual: true },
  ])('终局切换自动换边后私人、房主与访客一致 $initial / $manual', ({ initial, manual }) => {
    const one = matchConfig(gameRule, { ...config.settings, limit: 1 }, config.seats);
    const { room, act, sit, reply } = table(createArchive(one));
    const guest = room.join().id;
    sit(guest, 1);
    const options = roomOptions({ alternate: initial });
    const local = new PrivateRoom(one, options, pending, () => {});
    act(HOST, { action: 'options', options });
    const move = { action: 'move', board: 0, cell: 0, from: 'idle' } as const;
    act(HOST, move);
    expect(local.act(move).ok).toBe(true);
    local.act({ action: 'seat', player: 1, seat: random });
    if (manual) {
      act(HOST, { action: 'swap' });
      reply(guest);
      local.act({ action: 'swap' });
    }
    const before = room.view();
    expect(before.game.alternateNext).toBe(initial && !manual);
    const change = { action: 'options', options: { ...options, alternate: !initial } } as const;
    act(HOST, change);
    local.act(change);
    const packet = packRoom(room.view(), before);
    expect(packet.game?.archive).toBeUndefined();
    const received = nextView(JSON.parse(JSON.stringify(packet)), before)!;
    const swap = !initial && !manual;
    expect([room.view().game, received.game, local.session.progress()].map(p => p.alternateNext)).toEqual([swap, swap, swap]);
    expect(() => act(guest, { action: 'again' })).toThrow(RoomError);
    act(HOST, { action: 'again' });
    expect(local.act({ action: 'again' }).ok).toBe(true);
    const reversed = manual || swap;
    expect(room.view().places).toEqual(reversed ? [guest, HOST] : [HOST, guest]);
    expect(local.session.state.archive.config.seats[reversed ? 0 : 1].kind).toBe('ai');
    expect(room.view().round).toBe(2);
    local.session.dispose();
  });

  it('开局或继续时一并落子须同时有控制权和当手执子权，非法落子不启动棋局', () => {
    const { room, act, sit } = table();
    const guest = room.join().id;
    const first = { action: 'move', board: 0, cell: 1, from: 'idle' } as const;
    expect(() => act(HOST, first)).toThrow(RoomError);
    sit(guest, 1);
    expect(() => act(guest, first)).toThrow(RoomError);
    expect(room.view().game.run).toBe('idle');
    act(HOST, first);
    act(HOST, { action: 'pause' });
    const next = { action: 'move', board: 1, cell: 2, from: 'paused' } as const;
    expect(() => act(HOST, next)).toThrow(RoomError);
    act(HOST, { action: 'options', options: roomOptions({ guestPause: false }) });
    expect(() => act(guest, next)).toThrow(RoomError);
    act(HOST, { action: 'options', options: roomOptions({ guestPause: true }) });
    expect(() => act(guest, { ...next, board: 2 })).toThrow(RoomError);
    expect(room.view().game.run).toBe('paused');
    act(guest, next);
    expect(room.view().game.run).toBe('playing');
    expect(branchMoves(room.view().game.archive)).toEqual(['0-1', '1-2']);
  });

  it('共同试走须核对权限、落点和审批，退出后原谱不变', () => {
    const { room, act, reply, guest: { id: guest } } = playing();
    const observer = room.join().id;
    act(HOST, { action: 'move', board: 0, cell: 1 });
    act(guest, { action: 'move', board: 1, cell: 2 });
    const trial = { action: 'trialMove', branch: '1', at: 1, board: 1, cell: 4 } as const;
    expect(() => act(observer, trial)).toThrow(RoomError);
    expect(() => act(guest, { ...trial, board: 2 })).toThrow(RoomError);
    act(guest, trial);
    expect(room.view().requests[0]).toMatchObject({ ...trial, voters: [HOST] });
    reply(HOST, false);
    expect(room.view().game.archive.branches).toHaveLength(1);
    act(guest, trial);
    act(HOST, { action: 'options', options: roomOptions({ allowBranches: false }) });
    expect(room.view().requests).toEqual([]);
    expect(() => act(guest, trial)).toThrow(RoomError);
    act(HOST, { action: 'options', options: roomOptions({ allowBranches: true }) });
    act(guest, trial);
    reply(HOST);
    const { archive } = room.view().game;
    expect(archive.trialOrigin?.branch).toBe('1');
    expect(branchMoves(archive)).toEqual(['0-1', '1-4']);
    act(HOST, { action: 'delete', branch: archive.branch });
    expect(branchMoves(room.view().game.archive)).toEqual(['0-1', '1-2']);
  });

  it('回看分支落子按来源位置审批，收回权限或实战落子后原请求失效，同意时一次提交并暂停', () => {
    const { room, act, reply, x, o } = spectatingHost();
    const observer = room.join().id;
    expect(() => act(x, { action: 'move', board: 0, cell: 1, from: 'idle' })).toThrow(RoomError);
    act(HOST, { action: 'start' });
    act(x, { action: 'move', board: 0, cell: 1 });
    const fork = { action: 'forkMove', branch: '1', at: 1, board: 1, cell: 4 } as const;
    expect(() => act(o, fork)).toThrow(RoomError);
    act(o, { action: 'move', board: 1, cell: 2 });
    expect(() => act(observer, fork)).toThrow(RoomError);
    expect(() => act(o, { ...fork, board: 2 })).toThrow(RoomError);
    act(o, fork);
    const old = room.view().requests[0]!;
    expect(old).toMatchObject({ ...fork, voters: [x, HOST] });
    act(x, { action: 'move', board: 2, cell: 3 });
    expect(() => reply(HOST, true, old.id)).toThrow(RoomError);
    act(o, fork);
    act(HOST, { action: 'options', options: roomOptions({ allowBranches: false }) });
    expect(room.view().requests).toEqual([]);
    expect(() => act(o, fork)).toThrow(RoomError);
    act(HOST, { action: 'options', options: roomOptions({ allowBranches: true }) });
    act(o, fork);
    reply(x);
    const previous = room.view().game;
    expect(previous.run).toBe('playing');
    expect(previous.archive.branches).toHaveLength(1);
    reply(HOST);
    const { game } = room.view();
    expect(game).toMatchObject({ run: 'paused', archive: { branch: '1-1', cursor: 2 } });
    expect(branchMoves(game.archive)).toEqual(['0-1', '1-4']);
    expect(branchMoves(game.archive, '1')).toEqual(['0-1', '1-2', '2-3']);
  });

  it('只向主动收听的成员转发语音，关闭后重新允许也不能自动复用麦克风', () => {
    const { room, act } = table();
    function connect(id: number) {
      const socket = Object.assign(new EventEmitter(), { send: vi.fn(), close: vi.fn(), bufferedAmount: 0 });
      room.talk.connect(id, socket as unknown as WebSocket);
      return {
        voice: (mode: VoiceMode) => socket.emit('message', JSON.stringify({ type: 'voice', mode }), false),
        speak: () => socket.emit('message', Buffer.alloc(AUDIO_BYTES), true),
        heard: () => socket.send.mock.calls.filter(([data]) => Buffer.isBuffer(data)).length,
      };
    }
    const host = connect(HOST);
    const friend = connect(room.join().id);
    const observer = connect(room.join().id);
    host.voice('speak');
    friend.voice('listen');
    host.speak();
    expect([host.heard(), friend.heard(), observer.heard()]).toEqual([0, 1, 0]);
    for (const allowVoice of [false, true]) act(HOST, { action: 'options', options: roomOptions({ allowVoice }) });
    friend.voice('listen');
    host.speak();
    expect(friend.heard()).toBe(1);
  });

  it('房主修改联机权限只同步设置，不让另一方刚提交的落子失效', () => {
    const { room, act, guest: { id: friend } } = playing();
    act(HOST, { action: 'move', board: 0, cell: 0 });
    const before = room.view();
    const options = { ...before.options, allowVoice: false, allowChat: false, allowRates: false };
    expect(() => act(friend, { action: 'options', options })).toThrow(RoomError);
    act(HOST, { action: 'options', options });
    const packet = packRoom(room.view(), before);
    expect(packet.game).toBeUndefined();
    expect(unpackRoom(packet, before)?.options).toEqual(options);
    room.act(friend, before.revision, { action: 'move', board: 0, cell: 1 });
    expect(room.view().game.archive.cursor).toBe(2);
  });

  it('两端复用同一棋谱，暂停、继续只更新进度，失配才补全，迟到的消息不能覆盖新局', async () => {
    const { room, act, guest } = playing();
    for (let i = 0; i < 20; i++) {
      const { base } = tableFrame(room.view().game);
      const { board, cell } = base.legal[0]!;
      act(base.current ? guest.id : HOST, { action: 'move', board, cell });
    }
    const read = (view: RoomView, previous?: RoomView) =>
      nextView(JSON.parse(JSON.stringify(packRoom(view, previous))), previous ?? null)!;
    const first = room.view();
    const host = read(first), visitor = read(first);
    expect(host.game.archive).toEqual(visitor.game.archive);
    act(HOST, { action: 'pause' });
    const paused = room.view();
    expect(paused.revision).toBeGreaterThan(first.revision);
    expect(paused.contentVersion).toBe(first.contentVersion);
    const stopped = read(paused, host);
    expect(stopped.game).toEqual(paused.game);
    expect(stopped.game.archive.levels).toBe(host.game.archive.levels);
    expect(() => room.act(guest.id, first.revision, { action: 'start' })).toThrow(RoomError);
    act(HOST, { action: 'start' });
    const resumed = room.view();
    const latest = read(resumed, stopped);
    expect(latest.game.run).toBe('playing');
    expect(latest.game.archive.levels).toBe(host.game.archive.levels);
    expect(read(resumed, visitor).game).toEqual(latest.game);
    expect(nextView(packRoom(paused), latest)).toBe(latest);
    const full = [paused, resumed].map(view => packRoom(view));
    const deltas = [packRoom(paused, first), packRoom(resumed, paused)];
    expect(deltas.every(packet => packet.game && !packet.game.archive)).toBe(true);
    const bytes = (packets: typeof full) => packets.reduce((total, packet) => total + Buffer.byteLength(JSON.stringify({ result: packet })), 0);
    expect(bytes(deltas)).toBeLessThan(bytes(full));
    act(HOST, { action: 'note', branch: '1', step: 1, text: '第一步' });
    const annotated = room.view();
    expect(packRoom(annotated, latest).game?.archive).toBeDefined();
    act(HOST, { action: 'pause' });
    const changed = room.view();
    const delta = packRoom(changed, annotated);
    expect(nextView(delta, null)).toBeNull();
    expect(nextView(delta, latest)).toBeNull();
    expect(await room.wait(changed.version, new AbortController().signal, guest.id, latest.contentVersion)).toBe(true);
    const recovered = read(changed, latest);
    expect(recovered.game).toEqual(changed.game);
    const wrongBase = { ...latest, version: changed.version };
    expect(read(changed, wrongBase).game.archive.notes).toEqual(changed.game.archive.notes);
    expect(read(room.afterWait(guest.token)).game).toEqual(recovered.game);
    act(HOST, { action: 'reset' });
    const reset = read(room.view(), recovered);
    expect(reset.game.archive.levels).toHaveLength(0);
    expect(nextView(packRoom(changed), reset)).toBe(reset);
  });

  it('暂停时 AI 交付只同步暂存状态和时钟，继续时落子携带最终用时', async () => {
    vi.useFakeTimers();
    try {
      const { room, act } = table(createArchive(config), () => ({
        request: () => ({ result: Promise.resolve({ board: asBoardId(1), cell: asCellId(2) }), cancel() {} }),
        dispose() {},
      }));
      act(HOST, { action: 'seat', player: 1, seat: random });
      act(HOST, { action: 'move', board: 0, cell: 1, from: 'idle' });
      const first = room.view();
      act(HOST, { action: 'pause' });
      vi.advanceTimersByTime(600);
      await Promise.resolve();
      const packet = packRoom(room.view(), first);
      expect(packet.game?.archive).toBeUndefined();
      const staged = nextView(packet, first)!;
      expect(staged.game).toMatchObject({ run: 'paused', thinking: false, staged: true, clockMs: 600, archive: { turnElapsedMs: 600 } });
      expect(staged.game.archive.levels).toBe(first.game.archive.levels);
      vi.advanceTimersByTime(1000);
      act(HOST, { action: 'start' });
      const delivered = nextView(packRoom(room.view(), staged), staged)!;
      expect(delivered.game.archive.levels[1]!.options[0]!.thinkingMs).toBe(600);
      expect(delivered.contentVersion).toBe(staged.contentVersion + 1);
    } finally { vi.useRealTimers(); }
  });

  it('旁观者进出不影响已发出的落子，同一空位只能被先到的人占用', () => {
    const { room, act, sit } = table();
    const a = room.join('青山').id;
    const b = room.join().id;
    const before = room.view();
    expect(before.places).toEqual([HOST, null]);
    expect(() => act(HOST, { action: 'start' })).toThrow(RoomError);
    sit(a, 1);
    expect(() => room.act(b, before.revision, { action: 'sit', member: b, player: 1 })).toThrow(RoomError);
    expect(() => act(b, { action: 'stand', member: HOST })).toThrow(RoomError);
    expect(() => act(b, { action: 'swap' })).toThrow(RoomError);
    act(HOST, { action: 'start' });
    const revision = room.view().revision;
    act(a, { action: 'swap' });
    const request = room.view().requests[0]!;
    room.join();
    room.leave(b);
    room.act(HOST, revision, { action: 'move', board: 0, cell: 0 });
    expect(() => act(HOST, { action: 'reply', id: request.id, accept: true })).toThrow(RoomError);
    expect(() => act(HOST, { action: 'move', board: 0, cell: 1 })).toThrow(RoomError);
    act(a, { action: 'stand', member: a });
    expect(room.view()).toMatchObject({ places: [HOST, null], game: { run: 'paused', archive: { cursor: 1 } } });
  });

  it('房主观战时，代两人发起换边要双方同意，棋手之间可以直接协商悔棋', () => {
    const { room, act, reply, x: a, o: b } = spectatingHost();
    act(HOST, { action: 'start' });
    act(a, { action: 'move', board: 0, cell: 0 });
    act(HOST, { action: 'swap' });
    reply(a);
    expect(room.view().places).toEqual([a, b]);
    expect(() => reply(HOST)).toThrow(RoomError);
    reply(b);
    expect(room.view()).toMatchObject({ places: [b, a], game: { run: 'paused' } });
    act(a, { action: 'undo', branch: '1', to: 0 });
    expect(() => reply(HOST)).toThrow(RoomError);
    reply(b);
    expect(room.view().game).toMatchObject({ run: 'paused', archive: { cursor: 0 } });
  });

  it('回看撤销按指定分支和步数审批，落子后旧请求作废', () => {
    const { room, act, reply, guest: { id: guest } } = playing();
    const watcher = room.join().id;
    for (let i = 0; i < 4; i++) act(i % 2 ? guest : HOST, { action: 'move', board: i, cell: i + 1 });
    const undo = { action: 'undo', branch: '1', to: 1 } as const;
    expect(() => act(watcher, undo)).toThrow(RoomError);
    for (const to of [-1, 0.5, 4, 5]) expect(() => act(guest, { ...undo, to })).toThrow(RoomError);
    act(guest, undo);
    const pending = room.view().requests[0]!;
    expect(pending).toMatchObject({ ...undo, voters: [HOST] });
    act(HOST, { action: 'move', board: 4, cell: 5 });
    expect(() => reply(HOST, true, pending.id)).toThrow(RoomError);
    act(guest, undo);
    reply(HOST, false);
    expect(room.view().game.archive.cursor).toBe(5);
    act(guest, undo);
    reply(HOST);
    expect(room.view().game).toMatchObject({ run: 'paused', archive: { branch: '1', cursor: 1 } });
  });

  it('分支变更需房主与棋手同意，关闭申请会撤回旧请求，非实战编辑不打断实战', () => {
    const { room, act, reply, x, o } = spectatingHost();
    act(HOST, { action: 'start' });
    act(x, { action: 'move', board: 0, cell: 1 });
    act(o, { action: 'move', board: 1, cell: 2 });
    const fork = { action: 'fork', branch: '1', at: 1, trial: false } as const;
    act(o, fork);
    reply(x);
    expect(room.view().game.archive.branch).toBe('1');
    act(HOST, { action: 'options', options: roomOptions({ allowBranches: false }) });
    expect(room.view().requests).toEqual([]);
    expect(() => act(x, fork)).toThrow(RoomError);
    act(HOST, fork);
    reply(x);
    reply(o);
    expect(room.view().game).toMatchObject({ run: 'paused', archive: { branch: '1-1', cursor: 1 } });
    act(HOST, { action: 'start' });
    act(o, { action: 'move', board: 1, cell: 3 });
    const trim = { action: 'undo', branch: '1', to: 0 } as const;
    expect(() => act(x, trim)).toThrow(RoomError);
    act(HOST, { action: 'note', branch: '1', step: 2, text: '另一条线' });
    act(HOST, { action: 'note', branch: '1-1', step: 2, text: '实战' });
    act(HOST, trim);
    const { game } = room.view();
    expect(game).toMatchObject({ run: 'playing', archive: { branch: '1-1', cursor: 2 } });
    expect(game.archive.notes).toEqual({ '0-1/1-3': '实战' });
    expect(game.archive.branches[1]!.forkAt).toBe(0);
    expect(() => act(o, { action: 'delete', branch: '1-1' })).toThrow(RoomError);
    act(HOST, { action: 'switch', branch: '1' });
    reply(x);
    reply(o);
    expect(room.view().game.archive).toMatchObject({ branch: '1', cursor: 0 });
  });

  it('从别的分支共同推演，读档后退出仍回原实战，删除当前分支须获同意并回到父分支末尾', () => {
    const { room, act, reply, guest: { id: guest } } = playing();
    const watcher = room.join().id;
    act(HOST, { action: 'move', board: 0, cell: 1 });
    const fork = { action: 'fork', branch: '1', at: 0, trial: false } as const;
    act(HOST, fork);
    reply(guest);
    act(guest, { ...fork, trial: true });
    reply(HOST);
    const step = { action: 'move', board: 2, cell: 3 } as const;
    expect(() => act(watcher, step)).toThrow(RoomError);
    act(guest, step);
    act(guest, { action: 'move', board: 3, cell: 4 });
    expect(() => act(HOST, fork)).toThrow(RoomError);
    expect(() => act(HOST, { action: 'delete', branch: '1-1' })).toThrow(RoomError);
    const saved = saveArchive(room.view().game.archive);
    act(HOST, { action: 'load', archive: saved });
    act(guest, { action: 'delete', branch: 'D-1' });
    reply(HOST);
    expect(room.view().game.archive).toMatchObject({ branch: '1-1', cursor: 0 });
    act(HOST, { action: 'delete', branch: '1-1' });
    expect(room.view().game.archive.branch).toBe('1-1');
    reply(guest);
    const { archive } = room.view().game;
    expect(archive).toMatchObject({ branch: '1', cursor: 1 });
    expect(archive.branches).toHaveLength(1);
    expect(branchMoves(archive)).toEqual(['0-1']);
  });

  it('审批覆盖入座和让座，相关人离座或棋手类型变化后旧请求失效', () => {
    const { room, act, sit, reply } = table();
    const a = room.join().id, b = room.join().id;
    act(HOST, { action: 'options', options: roomOptions({ approveSeats: true }) });
    sit(a, 1);
    sit(b, 1);
    expect(room.view().places[1]).toBeNull();
    reply(HOST);
    expect(room.view().requests).toEqual([]);
    sit(HOST, 1, b);
    reply(b);
    expect(room.view().places[1]).toBe(a);
    reply(a, false);
    sit(a, 1, b);
    reply(HOST);
    reply(b);
    expect(room.view().places).toEqual([HOST, b]);
    const setAI = () => act(HOST, { action: 'seat', player: 1, seat: random });
    expect(setAI).toThrow(RoomError);
    sit(a, 1);
    act(b, { action: 'stand', member: b });
    expect(room.view().requests).toEqual([]);
    sit(a, 1);
    const old = room.view().requests[0]!.id;
    setAI();
    expect(() => reply(HOST, true, old)).toThrow(RoomError);
    sit(b, 1);
    const take = room.view().requests[0]!.id;
    act(HOST, { action: 'seat', player: 1, seat: { kind: 'human' } });
    expect(() => reply(HOST, true, take)).toThrow(RoomError);
  });

  it('代下须双方同意，观众不能发起，收回分支权限时取消待批请求', () => {
    const { room, act, sit, reply } = table(createArchive(config), pending);
    const guest = room.join().id, spectator = room.join().id;
    act(HOST, { action: 'stand', member: HOST });
    sit(guest, 0);
    act(HOST, { action: 'seat', player: 1, seat: random });
    act(HOST, { action: 'start' });
    act(guest, { action: 'move', board: 0, cell: 1 });
    const move = { action: 'substitute', board: 1, cell: 2, fork: true } as const;
    expect(() => act(HOST, move)).toThrow(RoomError);
    act(HOST, { action: 'pause' });
    expect(() => act(spectator, move)).toThrow(RoomError);
    expect(() => act(HOST, { ...move, board: 2 })).toThrow(RoomError);
    act(HOST, move);
    expect(room.view().requests[0]?.voters).toEqual([guest]);
    expect(() => act(HOST, { action: 'start' })).toThrow(RoomError);
    reply(guest, false);
    expect(branchMoves(room.view().game.archive)).toEqual(['0-1']);
    const options = roomOptions({ guestPause: true, allowBranches: true });
    act(HOST, { action: 'options', options });
    act(guest, move);
    const old = room.view().requests[0]!;
    expect(old.voters).toEqual([HOST]);
    act(HOST, { action: 'options', options: { ...options, allowBranches: false } });
    expect(() => reply(HOST, true, old.id)).toThrow(RoomError);
    expect(() => act(guest, move)).toThrow(RoomError);
    act(guest, { ...move, fork: false });
    reply(HOST);
    const { game } = room.view();
    expect(game.run).toBe('paused');
    expect(branchMoves(game.archive)).toEqual(['0-1', '1-2']);
    expect(game.archive.config.seats[1].kind).toBe('ai');
    expect(game.archive.levels[1]!.options[0]!.seats[1].kind).toBe('human');
  });

  it('AI 只接替房主确认的棋手，邀请观众接手时保留 AI 直到同意', () => {
    const { room, act, sit, reply } = table();
    const a = room.join().id, b = room.join().id;
    sit(a, 1);
    act(HOST, { action: 'start' });
    sit(b, 1);
    const change = { action: 'seat', player: 1, seat: random, replace: a } as const;
    expect(() => act(a, change)).toThrow(RoomError);
    expect(() => act(HOST, { ...change, replace: b })).toThrow(RoomError);
    expect(() => act(HOST, { ...change, seat: { ...change.seat, aiId: 'invalid' } })).toThrow(RoomError);
    expect(() => act(HOST, { ...change, seat: {
      kind: 'ai', aiId: 'gnn', settings: { model: 'not-installed' },
    } })).toThrow('模型');
    expect(room.view()).toMatchObject({ places: [HOST, a], game: { run: 'playing' } });
    act(HOST, change);
    expect(room.view()).toMatchObject({ places: [HOST, null], requests: [], game: { run: 'paused' } });
    sit(a, 1);
    expect(room.view().requests[0]!.voters).toEqual([HOST]);
    expect(() => reply(a)).toThrow(RoomError);
    reply(HOST, false);
    sit(HOST, 1, b);
    expect(room.view().game.archive.config.seats[1]).toEqual(change.seat);
    reply(b);
    expect(room.view().places).toEqual([HOST, b]);
    expect(room.view().game.archive.config.seats[1].kind).toBe('human');
  });

  it('换规则先校验，失败不动原局，成功保留座位、连接和权限', () => {
    const { room, act, sit } = table();
    const options = roomOptions({ allowHints: true, guestPause: true, allowUndo: false });
    act(HOST, { action: 'options', options });
    const visitor = room.join();
    const guest = visitor.id;
    sit(guest, 1);
    expect(() => act(guest, { action: 'start' })).toThrow(RoomError);
    act(HOST, { action: 'start' });
    act(HOST, { action: 'move', board: 0, cell: 0 });
    act(guest, { action: 'pause' });
    expect(() => act(guest, { action: 'undo', branch: '1', to: 0 })).toThrow(RoomError);
    const rules = { ruleId: gameRule.meta.id, settings: presetSettings('conquest-default') };
    expect(() => act(guest, { action: 'reset', rules })).toThrow(RoomError);
    expect(() => act(HOST, { action: 'reset', rules: { ...rules, settings: { firstCells: '999' } } })).toThrow(RoomError);
    expect(room.view()).toMatchObject({ round: 1, game: { run: 'paused', archive: { cursor: 1 } } });
    act(HOST, { action: 'reset', rules });
    expect(room.afterWait(visitor.token)).toMatchObject({
      round: 2, options, places: [HOST, guest], game: { run: 'idle', archive: { cursor: 0, config: { ...rules, seats: config.seats } } },
    });
  });

  it('本地模型交给房间前仅转换当前座位，历史 AI 落子留在棋谱中', async () => {
    const gnn = gameRule.ais.find(ai => ai.id === 'gnn')!;
    const model = 'local-' + 'a'.repeat(32);
    const seat = { kind: 'ai', aiId: gnn.id, settings: withDefaults(gnn.settings(), { model }) } as const;
    const local = new Session(gameRule, {
      request: () => ({ result: Promise.resolve({ board: asBoardId(0), cell: asCellId(1) }), cancel() {} }),
      dispose() {},
    }, { ...config, seats: [seat, { kind: 'human' }] });
    expect(local.start().ok).toBe(true);
    await Promise.resolve();
    expect(local.play({ board: asBoardId(1), cell: asCellId(2) }).ok).toBe(true);
    const source = { ...local.state.archive, turnElapsedMs: 120 };
    local.dispose();
    const shared = sharedArchive(source);
    expect(sharedArchive(shared)).toBe(shared);
    const { room } = table(shared);
    const { archive } = room.view().game;
    expect(archive.config.seats).toEqual(config.seats);
    expect(archive.turnElapsedMs).toBe(0);
    expect(archive.levels[0]!.options[0]!.seats[0]).toEqual(seat);
    expect(source.config.seats[0]).toBe(seat);
  });

  it('开房和载入副本公开全部分支与备注，成员的回看位置互不影响', () => {
    const local = new Session(gameRule, humanGame(), config);
    local.start();
    local.play({ board: asBoardId(0), cell: asCellId(1) });
    local.play({ board: asBoardId(1), cell: asCellId(2) });
    local.setNote(0, '共用前缀');
    local.createBranch(1, false);
    local.play({ board: asBoardId(1), cell: asCellId(3) });
    local.setNote(1, '另一种走法');
    local.jumpTo(0);
    const original = local.frozenArchive();
    local.dispose();
    const { room, act } = table(original);
    const visitor = room.join();
    const receive = () => unpackRoom(JSON.parse(JSON.stringify(packRoom(room.afterWait(visitor.token)))))!;
    const view = receive();
    expect(view.game.archive).toEqual({ ...original, cursor: 2 });
    const main = original.branches[0]!.name;
    const review = { branch: main, cursor: 1 };
    const incoming = roomTransition(view, null, visitor.id, false, review);
    expect(incoming).toMatchObject({ first: true, review: LIVE_VIEW, persist: false });
    expect(roomTransition(view, null, HOST, false, review)).toMatchObject({ review, persist: true });
    const leave = privateRound({ source: 'host', game: view.game, review, id: 'my-save' });
    expect(leave.review).toEqual(review);
    expect(leave.archive).toBe(view.game.archive);
    const liveReview = privateRound({ source: 'host', game: view.game, review: { branch: null, cursor: 1 }, id: 'my-save' });
    expect(liveReview).toMatchObject({ started: true, archive: { cursor: 1 }, review: LIVE_VIEW, id: 'my-save' });
    const frame = tableFrame(view.game, null, main);
    expect(frame.base.reviewing).toBe(true);
    expect(branchMoves(frame.base.archive)).toEqual(['0-1', '1-2']);
    expect(branchMoves(room.view().game.archive)).toEqual(['0-1', '1-3']);
    expect(() => act(visitor.id, { action: 'note', branch: original.branch, step: 1, text: '' })).toThrow(RoomError);
    act(HOST, { action: 'load', archive: saveArchive(original) });
    expect(receive().game.archive.notes).toEqual(original.notes);
  });

  it('观战断线不暂停，棋手断线保留座位并暂停，移出后旧连接不再接收棋局', async () => {
    const { room, act, guest: a } = playing();
    const b = room.join();
    const signal = new AbortController().signal;
    const hold = (id: number) => room.wait(room.view().version, signal, id);
    const both = [hold(HOST), hold(a.id)];
    room.expire(Date.now() + 6_000);
    await Promise.all(both);
    expect(room.view().game.run).toBe('playing');
    const host = hold(HOST);
    room.expire(Date.now() + 6_000);
    await host;
    expect(room.view()).toMatchObject({ places: [HOST, a.id], game: { run: 'paused' } });
    expect(() => act(HOST, { action: 'start' })).toThrow(RoomError);
    await room.wait(0, signal, a.id);
    act(HOST, { action: 'start' });
    const waiting = hold(a.id);
    act(HOST, { action: 'kick', member: a.id, close: true });
    await waiting;
    expect(() => room.afterWait(a.token)).toThrow(RoomError);
    expect(() => room.join()).toThrow(RoomError);
    expect(room.identify(b.token)).toBe(b.id);
  });
});
