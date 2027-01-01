import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { activeOf, branchMoves } from './archive';
import { loadArchive, saveArchive } from './storage/save';
import { undoPlan } from './edit';
import { gameRule as rule } from './rules';
import { Session, nextRound } from './session';
import { ai, config, human, line } from './test/game';
import { mv } from './test/mv';
import type { Move, Seats } from './types';
import type { AIHost, SearchHandle } from './aiHost';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const tick = (ms: number) => vi.advanceTimersByTime(ms);

function table(seats: Seats = [human, ai]) {
  const calls: { resolve(move: Move | null): void; reject(error: Error): void; cancel: () => void }[] = [];
  const dispose = vi.fn();
  const host: AIHost = {
    request(): SearchHandle {
      const cancel = vi.fn();
      const result = new Promise<Move | null>((resolve, reject) => calls.push({ resolve, reject, cancel }));
      return { result, cancel, note: '分析' };
    },
    dispose,
  };
  const game = new Session(rule, host, { ...config, seats }, { moveDelayMs: 400 });
  onTestFinished(() => { if (!dispose.mock.calls.length) game.dispose(); });
  const steps = () => activeOf(game.state.archive);
  const respond = async (move: Move | null = game.snapshot().legal[0]!, index = calls.length - 1) => {
    calls[index]!.resolve(move);
    await Promise.resolve();
  };
  return { game, host, calls, steps, respond };
}

function started(seats: Seats, ...moves: Move[]) {
  const match = table(seats);
  expect(match.game.start().ok).toBe(true);
  for (const move of moves) expect(match.game.play(move).ok).toBe(true);
  return match;
}

function finished() {
  const { game } = started([human, human]);
  while (!game.progress().outcome) expect(game.play(game.snapshot().legal[0]!).ok).toBe(true);
  return game;
}

it('开局、暂停和换手控制人类计时，取档与预览不改变时钟或光标', () => {
  const { game } = table([human, human]);
  tick(1000);
  expect(game.clockMs()).toBe(0);
  expect(game.play(mv(0, 0)).ok).toBe(false);
  game.start();
  tick(123);
  expect(game.frozenArchive().turnElapsedMs).toBe(123);
  game.pause();
  tick(700);
  expect(game.play(mv(0, 0)).ok).toBe(false);
  game.start();
  tick(100);
  game.play(mv(0, 0));
  expect(game.snapshot().stepThinkingMs).toBe(223);
  expect(game.previewAt(0).archive.cursor).toBe(0);
  expect(game.state.archive.cursor).toBe(1);
  expect(game.clockMs()).toBe(0);
});

it('开局或继续时一并落子，失败不改变状态，成功只计入未暂停的时间并遵守落子间隔', async () => {
  const { game, respond, steps } = table();
  const states: number[] = [];
  game.subscribe(() => states.push(steps()));
  tick(5000);
  expect(game.play(mv(9, 0), 'idle').ok).toBe(false);
  expect(states).toEqual([]);
  expect(game.play(mv(0, 0), 'idle').ok).toBe(true);
  expect(states[0]).toBe(1);
  expect(game.snapshot()).toMatchObject({ run: 'playing', stepThinkingMs: 0 });
  await respond(mv(0, 1));
  tick(399);
  expect(steps()).toBe(1);
  tick(124);
  game.pause();
  const paused = game.state;
  tick(5000);
  expect(game.play(mv(1, 0), 'idle').ok).toBe(false);
  expect(game.play(mv(0, 0), 'paused').ok).toBe(false);
  expect(game.state).toBe(paused);
  expect(game.play(mv(1, 0), 'paused').ok).toBe(true);
  expect(game.snapshot()).toMatchObject({ run: 'playing', stepThinkingMs: 123 });
});

it('终局回看可以分支落子，保留原棋谱，可从另一条分支末尾继续分叉，推演不能派生分支', () => {
  const game = finished();
  const original = branchMoves(game.state.archive);
  game.setSeat(1, ai);
  game.jumpTo(1);
  const before = game.state;
  expect(game.forkMove(mv(1, 0), '1', 1).ok).toBe(false);
  expect(game.forkMove(mv(0, 2), '1', original.length).ok).toBe(false);
  expect(game.state).toBe(before);
  expect(game.forkMove(mv(0, 2), '1', 1).ok).toBe(true);
  expect(game.state).toMatchObject({ run: 'paused', archive: { branch: '1-1', cursor: 2 } });
  expect(game.snapshot().stepThinkingMs).toBeNull();
  game.switchBranch('1');
  expect(game.forkMove(mv(2, 1), '1-1', 2).ok).toBe(true);
  const saved = loadArchive(rule, saveArchive(game.frozenArchive()));
  expect(branchMoves(saved)).toEqual(['0-0', '0-2', '2-1']);
  expect(branchMoves(saved, '1')).toEqual(original);
  expect(branchMoves(saved, '1-1')).toEqual(['0-0', '0-2']);
  expect(saved.config.seats[1]).toEqual(ai);
  expect(saved.levels[1]!.options.find(o => o.branches.includes('1-1'))!.seats[1]).toEqual(human);
  game.createBranch(1, true);
  expect(game.forkMove(mv(0, 1), '1', 1).ok).toBe(false);
  expect(game.play(mv(0, 1), 'paused').ok).toBe(true);
});

it('暂停只挡投递，最小间隔从上次落子算，回看光标不跟着 AI 移动', async () => {
  const { game, calls, steps, respond } = started([human, ai], mv(0, 0));
  tick(50);
  game.pause();
  game.setNote(0, '开局');
  game.jumpTo(0);
  tick(100);
  await respond(mv(0, 1));
  expect(game.snapshot().staged).toBe(true);
  tick(200);
  game.start();
  tick(49);
  expect(steps()).toBe(1);
  tick(1);
  expect(steps()).toBe(2);
  expect(calls).toHaveLength(1);
  expect(game.snapshot()).toMatchObject({ branchHands: [1, 1], archive: { cursor: 0 } });
  expect(game.state.archive.levels[1]!.options[0]!.thinkingMs).toBe(150);
  expect(game.state.archive.notes).toEqual({ '0-0': '开局', '0-0/0-1': '分析' });
});

it('AI 首步与慢搜索无需额外等候，修改最小间隔也能影响已算完的落子', async () => {
  const { game, steps, respond } = started([ai, ai]);
  expect(game.play(mv(0, 1)).ok).toBe(false);
  await respond();
  expect(steps()).toBe(1);
  tick(700);
  await respond();
  expect(steps()).toBe(2);
  tick(200);
  await respond();
  expect(steps()).toBe(2);
  game.setOptions({ moveDelayMs: 100 });
  expect(steps()).toBe(3);
});

it('调整其他座位不重置思考和待落子，调整当前座位会取消并归零', async () => {
  const { game, calls, steps, respond } = started([human, ai], mv(0, 0));
  game.pause();
  tick(200);
  game.setSeat(0, ai);
  expect(game.clockMs()).toBe(200);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.cancel).not.toHaveBeenCalled();
  game.setSeat(1, { ...ai, aiId: 'mcts' });
  expect(game.clockMs()).toBe(0);
  expect(calls[0]!.cancel).toHaveBeenCalledOnce();
  await respond(mv(0, 2), 0);
  expect(game.snapshot().thinking).toBe(true);
  tick(30);
  await respond();
  game.setSeat(0, human);
  expect(game.snapshot().staged).toBe(true);
  expect(game.clockMs()).toBe(30);
  game.setSeat(1, human);
  game.start();
  tick(1000);
  expect(steps()).toBe(1);
  expect(game.clockMs()).toBe(1000);
});

it('切换记录搜索信息不重开搜索，落子时按最新开关写备注', async () => {
  const seat = (noteInfo: boolean) => ({ ...ai, aiId: 'mcts', settings: { noteInfo } });
  const { game, calls, respond } = started([seat(false), seat(true)]);
  tick(80);
  game.setSeat(0, seat(true));
  expect(game.clockMs()).toBe(80);
  await respond();
  await respond();
  game.setSeat(1, seat(false));
  expect(game.snapshot().staged).toBe(true);
  expect(calls).toHaveLength(2);
  tick(400);
  expect(game.state.archive.notes).toEqual({ '0-0': '分析' });
});

it('换边保留落子时的座位，旧 AI 的答案不能代替新棋手落子', async () => {
  const { game, respond, steps } = started([human, ai], mv(0, 0));
  game.swapSeats();
  expect(game.state.run).toBe('paused');
  expect(game.state.archive.config.seats).toEqual([ai, human]);
  expect(game.state.archive.levels[0]!.options[0]!.seats).toEqual([human, ai]);
  game.start();
  await respond();
  tick(1000);
  expect(steps()).toBe(1);
  expect(game.play(mv(0, 1)).ok).toBe(true);
});

it('代下与分支一起提交，落子身份随棋谱保存，旧搜索和用时不能落入新回合', async () => {
  const { game, respond, calls } = started([ai, ai]);
  expect(game.substitute(mv(0, 0), true).ok).toBe(false);
  game.pause();
  await respond(mv(0, 1));
  const before = game.state.archive;
  expect(game.substitute(mv(9, 0), true).ok).toBe(false);
  expect(game.state.archive).toBe(before);
  expect(game.snapshot().staged).toBe(true);
  expect(game.substitute(mv(0, 0), true).ok).toBe(true);
  expect(game.state).toMatchObject({ run: 'paused', pending: null, archive: { branch: '1-1', cursor: 1 } });
  expect(branchMoves(game.state.archive, '1')).toEqual([]);
  expect(calls).toHaveLength(2);
  await respond(mv(0, 2));
  game.start();
  tick(399);
  expect(activeOf(game.state.archive)).toBe(1);
  tick(1);
  game.pause();
  const saved = loadArchive(rule, saveArchive(game.frozenArchive()));
  expect(branchMoves(saved)).toEqual(['0-0', '0-2']);
  expect(saved.config.seats).toEqual([ai, ai]);
  expect(saved.levels[0]!.options[0]!.seats).toEqual([human, ai]);
  expect(saved.levels[0]!.options[0]!.thinkingMs).toBeUndefined();
  expect(saved.levels[1]!.options[0]!.seats).toEqual([ai, ai]);
  expect(undoPlan(saved)).toMatchObject({ to: 0 });
  expect(game.substitute(mv(2, 1), false).ok).toBe(true);
  expect(calls[2]!.cancel).toHaveBeenCalledOnce();
  await respond(mv(2, 0), 2);
  expect(branchMoves(game.state.archive)).toEqual(['0-0', '0-2', '2-1']);
  expect(game.snapshot().staged).toBe(false);
});

it('终局后切换自动换边立即更新下一局，手动换边后不再重复', () => {
  const game = finished();
  game.setSeat(1, ai);
  const saved = game.state.archive;
  const changes: boolean[] = [];
  game.subscribe(() => changes.push(game.snapshot().alternateNext));
  for (const alternate of [true, false, false, true]) {
    game.setOptions({ alternate });
    expect(nextRound(game.progress()).seats).toEqual(alternate ? [ai, human] : [human, ai]);
    expect(game.state.archive).toBe(saved);
  }
  expect(changes).toEqual([true, false, true]);
  game.swapSeats();
  game.setOptions({ alternate: false });
  game.setOptions({ alternate: true });
  expect(changes).toEqual([true, false, true, false]);
  expect(nextRound(game.progress()).seats).toEqual([ai, human]);
});

it('复盘试走和首手同时生效，退出后保留实战棋谱、暂停状态和已用时间', () => {
  const { game } = started([human, human], mv(0, 0), mv(0, 1));
  tick(180);
  game.pause();
  const before = game.state;
  expect(game.forkMove(mv(1, 0), '1', 1, true).ok).toBe(false);
  expect(game.state).toBe(before);
  expect(game.forkMove(mv(0, 2), '1', 1, true).ok).toBe(true);
  expect(game.snapshot()).toMatchObject({ trial: true, run: 'playing', stepThinkingMs: null });
  expect(branchMoves(game.state.archive)).toEqual(['0-0', '0-2']);
  expect(game.forkMove(mv(0, 3), '1', 1, true).ok).toBe(false);
  tick(1000);
  expect(game.play(mv(2, 1)).ok).toBe(true);
  game.deleteBranch(game.state.archive.branch);
  tick(1000);
  expect(game.state.run).toBe('paused');
  expect(game.clockMs()).toBe(180);
  expect(branchMoves(game.state.archive)).toEqual(['0-0', '0-1']);
  expect(game.state.archive.branches).toEqual(before.archive.branches);
});

it('推演耗时不计入原回合，退出后恢复原有计时', () => {
  const { game } = started([human, human]);
  tick(800);
  game.play(mv(0, 0));
  tick(1200);
  game.createBranch(0, true);
  tick(3500);
  game.play(mv(0, 0));
  expect(game.snapshot().stepThinkingMs).toBeNull();
  game.deleteBranch(game.state.archive.branch);
  tick(300);
  expect(game.clockMs()).toBe(1500);
  game.jumpTo(1);
  expect(game.snapshot().stepThinkingMs).toBe(800);
});

it('换分支、进入推演和撤销时作废旧搜索，推演只允许玩家落子', async () => {
  const { game, calls, respond } = started([human, ai], mv(0, 0));
  game.createBranch(1, true);
  await respond(mv(0, 1));
  expect(calls).toHaveLength(1);
  expect(game.play(mv(0, 2)).ok).toBe(true);
  game.switchBranch('1');
  expect(calls).toHaveLength(2);
  expect(branchMoves(game.state.archive)).toEqual(['0-0']);
  game.undoTo(0);
  await respond(mv(0, 1));
  expect(game.snapshot()).toMatchObject({ run: 'paused', thinking: false, staged: false });
  expect(branchMoves(game.state.archive)).toEqual([]);
});

it('读档失败不干扰原搜索，读档成功取消旧搜索并在暂停时为 AI 准备落子', async () => {
  const { game, calls, host, respond, steps } = started([ai, ai]);
  const bad = { ...line(1), config: { ...config, ruleId: 'unknown' } };
  expect(() => Session.restore(rule, host, bad)).toThrow();
  expect(game.load(bad).ok).toBe(false);
  expect(game.load({ ...line(1), cursor: 2 }).ok).toBe(false);
  expect(calls[0]!.cancel).not.toHaveBeenCalled();
  expect(game.load(line(1, [human, ai])).ok).toBe(true);
  await respond(mv(0, 1), 0);
  expect(game.snapshot()).toMatchObject({ run: 'paused', thinking: true });
  await respond();
  expect(steps()).toBe(1);
  game.start();
  expect(steps()).toBe(2);
  game.load({ ...line(1), turnElapsedMs: 45 });
  game.start();
  tick(55);
  expect(game.clockMs()).toBe(100);
});

it('缺少本地模型时可以读档回看，补齐后只预先思考，继续才落子', async () => {
  const { game, calls, steps, respond } = table();
  const seat = { kind: 'ai', aiId: 'gnn', settings: { model: 'custom', mode: 'puct' } } as const;
  game.setModels({ profile: { kind: 'line', preset: 'standard-default', kernel: 'standard' }, available: [], unsupported: [] });
  expect(game.load(line(0, [human, seat]), 'idle').ok).toBe(true);
  expect(game.play(mv(0, 0), 'idle').ok).toBe(false);
  expect(game.state.run).toBe('idle');
  expect(game.load(line(1, [human, seat])).ok).toBe(true);
  expect(game.start().ok).toBe(false);
  expect(game.snapshot()).toMatchObject({ run: 'paused', error: null, thinking: false });
  expect(calls).toHaveLength(0);
  game.setModels({ profile: { kind: 'line', preset: 'standard-default', kernel: 'standard' }, available: [{ id: 'custom', name: '本地模型', heads: 'value', verified: false }], unsupported: [] });
  await respond();
  expect(steps()).toBe(1);
  expect(game.start().ok).toBe(true);
  expect(steps()).toBe(2);
});

it('搜索报错、无结果或非法结果均暂停，释放后的结果不落子', async () => {
  for (const result of [null, mv(100, 1), new Error('中断')]) {
    const { game, calls, respond, steps, host } = table([ai, human]);
    game.start();
    if (result instanceof Error) { calls[0]!.reject(result); await Promise.resolve(); }
    else await respond(result);
    expect(game.state.error).toBeTruthy();
    expect(game.state.run).toBe('paused');
    game.start();
    game.dispose();
    await respond(mv(0, 0));
    expect(steps()).toBe(0);
    expect(host.dispose).toHaveBeenCalledOnce();
  }
});
