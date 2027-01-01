import { expect, it, vi } from 'vitest';
import {
  aiPresetFor, cellIndex, gameRule, loadArchive, matchConfig, presetSettings, roomOptions, ruleName, saveArchive,
  type SessionProgress,
} from '@uttt/core';
import { boardCells } from '../src/lib/decide/snap';
import { nextView } from '../src/lib/room/sync';
import { tableFrame } from '../src/lib/table';
import { PrivateRoom } from './match';
import { historyDecision, packRoom, positionOf, type RoomView } from './protocol';
import { humanGame, playing } from './test/room';

// 固定完整棋谱，用从 0 开始的宫号 × 每宫格数 + 格号记录。优化标准和连宫争分可重放同一条路线。
const sideOpening = [
  13, 39, 33, 57, 31, 42, 60, 59, 45, 0, 5, 50, 46, 15, 58, 36, 1, 12, 35, 79, 68, 49, 29, 19, 16,
  69, 62, 72, 3, 61, 67, 2, 26, 76, 56, 18, 4,
];
const records = [
  { id: 'standard-default', decision: 'macro', winner: 1, scores: [0, 0],
    moves: [
      9, 8, 79, 63, 2, 18, 1, 13, 42, 55, 17, 77, 51, 57, 27, 4, 37, 12, 29, 26, 74, 20, 19, 14, 53,
      76, 41, 47, 25, 71, 73, 22, 38, 0,
    ] },
  { id: 'standard-balanced', decision: 'macro', winner: 0, scores: [0, 0], moves: sideOpening },
  { id: 'scoring-default', decision: 'score', winner: 0, scores: [2, 0],
    moves: [
      30, 31, 38, 21, 27, 2, 18, 7, 63, 3, 33, 62, 80, 73, 10, 11, 25, 69, 58, 43, 71, 75, 34, 67, 41,
      49, 39, 28, 15, 55, 12, 29, 20, 26, 77, 48, 35, 79, 66, 32, 45, 6, 57,
    ] },
  { id: 'scoring-cross-balanced', decision: 'score', winner: 0, scores: [12, 7],
    moves: [
      27, 6, 58, 39, 35, 78, 55, 17, 72, 5, 52, 71, 79, 66, 34, 69, 57, 29, 26, 75, 33, 60, 62, 74, 20,
      21, 31, 41, 51, 59, 48, 32, 45, 2, 18, 8, 76, 36, 7, 68, 53, 73, 12, 30, 28, 9, 4, 40, 42, 54,
      0, 3,
    ] },
  { id: 'standard-lead', decision: null, winner: null, scores: [0, 0],
    moves: [
      68, 53, 74, 26, 79, 71, 75, 31, 42, 62, 78, 56, 18, 1, 15, 61, 67, 39, 33, 55, 17, 72, 8, 73, 16,
      64, 12, 27, 4, 37, 13, 38, 21, 35, 77, 45, 7, 69, 59, 48, 34, 66, 29, 22, 44, 80, 76, 40, 43, 63,
      2, 24, 58, 41, 49, 36, 5, 50, 51, 60, 57, 32, 46, 11, 23, 52, 65, 20, 19, 14, 47, 25, 70, 0, 3,
      28, 9, 6, 54, 10, 30,
    ] },
  { id: 'conquest-default', decision: 'territory', winner: 1, scores: [0, 0],
    moves: [
      11, 18, 2, 24, 59, 52, 63, 0, 5, 47, 19, 9, 8, 77, 48, 34, 71, 74, 23, 53, 73, 12, 32, 50, 22,
      37, 10, 15, 56, 21, 31, 38, 40, 39, 27, 43, 68, 80, 61, 70, 67, 36,
    ] },
  { id: 'standard-cancel', decision: 'macro', winner: 1, scores: [0, 0],
    moves: [
      67, 37, 10, 9, 7, 71, 76, 43, 63, 5, 45, 4, 40, 42, 58, 39, 34, 66, 35, 72, 0, 2, 19, 13, 38,
      21, 31, 36, 1, 15, 55, 11, 25, 65, 26, 77, 52, 68,
    ] },
  { id: 'conquest-retake', decision: 'territory', winner: 0, scores: [0, 0],
    moves: [
      31, 42, 58, 41, 45, 3, 28, 16, 67, 37, 10, 15, 55, 14, 48, 35, 76, 36, 4, 38, 18, 2, 25, 68, 51,
      59, 57, 27, 1, 12, 34, 71, 80, 78, 61, 65, 20, 22, 40, 75, 19, 17, 72,
    ] },
  { id: 'conquest-first', decision: 'territory', winner: 1, scores: [0, 0],
    moves: [
      13, 39, 33, 57, 31, 42, 60, 59, 45, 0, 5, 50, 46, 15, 58, 36, 1, 12, 35, 79, 68, 49, 40, 38, 25,
      69, 62, 72, 3, 30, 32, 47, 26, 76, 43, 63, 2, 20, 18, 8, 75, 27, 4, 37, 17, 80, 19, 11, 23, 48,
      34, 66, 28, 9,
    ] },
  { id: 'scoring-exclusive', decision: 'score', winner: 1, scores: [8, 11],
    moves: [
      38, 25, 69, 60, 54, 1, 13, 39, 31, 36, 5, 48, 29, 18, 6, 58, 40, 37, 10, 9, 3, 34, 63, 8, 75,
      33, 56, 19, 12, 27, 4, 43, 66, 28, 14, 53, 78, 57, 35, 77, 47, 26, 74, 23, 52, 49, 41, 51, 55, 80,
      76, 42, 59, 46, 15, 50, 30, 32, 21, 20, 2, 24, 62, 44, 73, 22, 61, 45, 0,
    ] },
  { id: 'line-points', decision: 'macro', winner: 0, scores: [3, 3], moves: sideOpening },
  { id: 'territory-sprint', decision: 'score', winner: 0, scores: [12, 0],
    moves: [
      13, 41, 52, 64, 14, 53, 75, 27, 0, 1, 11, 18, 7, 68, 49, 36, 6, 55, 15, 59, 51, 56, 20, 23, 46,
      9, 8,
    ] },
  { id: '4x3', decision: 'macro', winner: 1, scores: [0, 0],
    moves: [
      81, 112, 48, 0, 1, 12, 2, 28, 55, 94, 127, 92, 99, 37, 19, 87, 43, 90, 73, 20, 101, 67, 86, 25, 21,
      113, 60, 5, 61, 13, 16, 59, 136, 56, 98, 29, 64, 54, 72, 8, 96, 4, 51, 38, 26, 30, 83, 133, 15, 45,
      109, 14,
    ] },
];

function checkPosition(progress: SessionProgress, state: ReturnType<typeof gameRule.create>, client?: { view: RoomView; id: number }) {
  const { base, displayOutcome } = tableFrame(progress);
  const legal = gameRule.legal(state, state.grid);
  const selectable = [...new Set(legal.map(move => move.board))];
  expect(base.current).toBe(gameRule.current(state));
  expect(base.display.scores).toEqual(state.scores);
  expect(base.display.decision).toBe(state.decision);
  expect(base.legal).toEqual(legal);
  expect(base.view).toEqual(gameRule.view(state, state.grid, selectable));
  expect(displayOutcome).toEqual(gameRule.outcome(state, state.grid));
  const controls = !client || positionOf(client.view.places, client.id) === base.current;
  const cells = boardCells({ ...base, displayOutcome, showAhead: false }, controls);
  const available = legal.map(m => cellIndex(state.grid, m.board, m.cell));
  expect(cells.filter(c => c.available).map(c => c.index)).toEqual(available);
  expect(cells.filter(c => c.legal).map(c => c.index)).toEqual(controls ? available : []);
}

it.each(records)('$id 固定棋谱在私人对局、房主和访客端逐步一致', ({ id, moves, winner, decision, scores }) => {
  let settings = id === '4x3' ? { ...gameRule.defaults(), cols: 4, rows: 3, k: 3 } : presetSettings(id);
  if (id === 'standard-lead') {
    // 首版棋谱从八宫六格起步，仍按存档的首步范围重放。
    settings = { ...settings, firstCells: '3x3:0,40,0,130,0,130,0,40,0' };
    expect(ruleName(settings)).toBe('自定义规则');
    expect(aiPresetFor(settings)).toBe(id);
  }
  const config = matchConfig(gameRule, settings, [{ kind: 'human' }, { kind: 'human' }]);
  const options = roomOptions({ allowHints: true, allowRates: false, allowUndo: false });
  vi.useFakeTimers();
  const local = new PrivateRoom(config, options, humanGame, () => {});
  const { room, guest } = playing(config, options);
  const clients = [room.owner(), guest].map(ticket => ({ ...ticket, view: null as RoomView | null }));
  try {
    expect(local.act({ action: 'start' }).ok).toBe(true);
    let state = gameRule.create(settings);
    for (let step = 0; step <= moves.length; step++) {
      checkPosition(local.session.progress(), state);
      for (const client of clients) {
        const packet = packRoom(room.afterWait(client.token), client.view ?? undefined);
        const view = nextView(JSON.parse(JSON.stringify(packet)), client.view)!;
        client.view = view;
        checkPosition(view.game, state, { view, id: client.id });
        if (step === 1) {
          expect(view.options).toMatchObject({ allowHints: true, allowRates: false });
          expect(historyDecision(view, client.id, { action: 'undo', branch: '1', to: 0 })).toBe('房主已关闭悔棋。');
        }
      }
      if (step === moves.length) break;
      const move = gameRule.legal(state, state.grid).find(m => cellIndex(state.grid, m.board, m.cell) === moves[step]);
      if (!move) throw new Error(`第 ${step + 1} 步不再合法`);
      const command = { action: 'move', board: move.board, cell: move.cell } as const;
      const mover = clients[gameRule.current(state)]!;
      vi.advanceTimersByTime(23);
      expect(local.act(command).ok).toBe(true);
      room.act(mover.id, mover.view!.revision, command);
      state = gameRule.apply(state, state.grid, move);
    }
    expect(state.decision).toBe(decision);
    expect(state.scores).toEqual(scores);
    expect(local.session.progress().outcome).toEqual(winner === null ? { kind: 'draw' } : { kind: 'win', winner });
    const archive = local.session.frozenArchive();
    for (const copy of [archive, ...clients.map(c => c.view!.game.archive)]) {
      const loaded = loadArchive(gameRule, JSON.parse(JSON.stringify(saveArchive(copy))));
      expect(loaded).toEqual(archive);
    }
  } finally {
    local.session.dispose();
    vi.useRealTimers();
  }
});
