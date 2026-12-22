import { afterEach, expect, it, vi } from 'vitest';
import { Session, standardRule as rule, type EstimateHost, type EstimateRequest, type WinRateEstimate } from '@uttt/core';
import { EstimateScheduler } from './estimate';
import { Fairness, FAIRNESS_BATCH } from './fairness';

const settings = rule.defaults();
const budget = { playouts: 20, timeLimitMs: 0 };
afterEach(() => { vi.useRealTimers(); });

function pending() {
  const calls: { request: EstimateRequest; land: (n: number) => void; fail(): void; cancel: () => void }[] = [];
  const createHost = (): EstimateHost => ({
    dispose() {},
    estimate(request) {
      const cancel = vi.fn();
      const result = new Promise<WinRateEstimate>((resolve, reject) => {
        calls.push({
          request, cancel, fail: () => reject(new Error('搜索中断')),
          land: n => resolve({ playouts: n, wins: [n, 0], draws: 0, plies: n, elapsedMs: 5, truncated: false, decided: false }),
        });
      });
      return { result, cancel };
    },
  });
  return { calls, createHost };
}

it('评估开局时按固定次数采样，恢复后不重算，丢弃上一批迟到的结果', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Fairness(createHost, 123);
  meter.watch(rule, settings);
  await vi.advanceTimersByTimeAsync(300);
  expect(calls[0]!.request.budget).toEqual({ playouts: FAIRNESS_BATCH, timeLimitMs: 0 });
  calls[0]!.land(21);
  await vi.advanceTimersByTimeAsync(100);
  meter.pause();
  const before = meter.snapshot();
  expect(before).toMatchObject({ playouts: 21, busyMs: 5, elapsedMs: 400 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(meter.snapshot()).toEqual(before);
  meter.watch(rule, settings);
  await vi.advanceTimersByTimeAsync(300);
  expect(calls[2]!.request.rngSeed).not.toBe(calls[0]!.request.rngSeed);
  calls[1]!.land(77);
  calls[2]!.land(9);
  await Promise.resolve();
  expect(meter.snapshot().playouts).toBe(30);
  meter.watch(rule, { ...settings, routing: 'opposite' });
  expect(meter.snapshot().playouts).toBe(0);
  meter.watch(rule, settings);
  expect(meter.snapshot().playouts).toBe(30);
  meter.watch(rule, settings, 500);
  expect(meter.snapshot().playouts).toBe(0);
  await vi.advanceTimersByTimeAsync(300);
  expect(calls.at(-1)?.request.budget).toEqual({ playouts: 2, timeLimitMs: 0, movePlayouts: 500 });
  meter.markInvalid();
  expect(meter.snapshot()).toMatchObject({ state: 'invalid', playouts: 0, elapsedMs: 0 });
  meter.stop();
});

it('公平性计算失败时停止采样和计时', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Fairness(createHost);
  meter.watch(rule, settings);
  await vi.advanceTimersByTimeAsync(300);
  calls[0]!.fail();
  await vi.advanceTimersByTimeAsync(900);
  expect(calls).toHaveLength(1);
  expect(meter.snapshot()).toMatchObject({ state: 'failed', elapsedMs: 300 });
  meter.stop();
});

function position() {
  const { calls, createHost } = pending();
  const game = new Session(rule, { request() { throw Error(); }, dispose() {} }, {
    settings, ruleId: rule.meta.id, ruleVersion: rule.meta.version, maxMoves: 81,
    seats: [{ kind: 'human' }, { kind: 'human' }],
  });
  const scheduler = new EstimateScheduler({ createHost });
  scheduler.reset(rule.meta.id, 81, budget);
  game.start();
  const play = (n = 0) => game.play(game.snapshot().legal[n]!);
  const pump = () => {
    const { archive, grid } = game.snapshot();
    scheduler.sync(archive);
    scheduler.pump({ rule, archive, grid, hidden: null });
  };
  return { game, play, pump, scheduler, calls };
}

it('优先估算光标附近的局面，每次仅发一条，数值和用时跟随走法路径', async () => {
  vi.useFakeTimers();
  const { play, game, pump, calls, scheduler } = position();
  for (let i = 0; i < 4; i++) play();
  game.jumpTo(2);
  for (const [i, step] of [2, 3, 1, 4, 0].entries()) {
    pump();
    scheduler.drop();
    pump();
    expect(calls).toHaveLength(i + 1);
    vi.advanceTimersByTime(8 + i);
    calls[i]!.land(14 + i);
    await Promise.resolve();
    expect(scheduler.rates[step]?.playouts).toBe(14 + i);
    expect(scheduler.walls[step]).toBe(8 + i);
  }
  scheduler.drop();
  pump();
  expect(calls).toHaveLength(5);
  expect(scheduler.rates[4]?.playouts).toBe(17);
});

it('同一分支撤销后改走、修改模拟次数后，旧结果都不能覆盖新结果', async () => {
  const { play, game, pump, calls, scheduler } = position();
  play();
  pump();
  calls[0]!.land(17);
  game.undoTo(0);
  game.start();
  play(4);
  pump();
  await Promise.resolve();
  expect(scheduler.rates[1]).toBeUndefined();
  expect(scheduler.walls[1]).toBeUndefined();
  pump();
  scheduler.setBudget({ ...budget, playouts: 40 });
  expect(calls[1]!.cancel).toHaveBeenCalledOnce();
  calls[1]!.land(20);
  await Promise.resolve();
  pump();
  expect(scheduler.rates[1]).toBeUndefined();
  expect(calls[2]!.request.budget.playouts).toBe(40);
  calls[2]!.land(40);
  await Promise.resolve();
  expect(scheduler.rates[1]?.playouts).toBe(40);
});

it('逐手对弈只累计完整的两局，跟随光标并按原路径续算', async () => {
  const { play, game, pump, calls, scheduler } = position();
  scheduler.setBudget({ ...budget, playouts: 4, movePlayouts: 100 });
  play();
  pump();
  expect(calls[0]!.request.budget.playouts).toBe(2);
  calls[0]!.land(2);
  await Promise.resolve();
  expect(scheduler.rates[1]).toMatchObject({ playouts: 2, targetGames: 4 });
  pump();
  game.jumpTo(0);
  pump();
  expect(calls[1]!.cancel).toHaveBeenCalledOnce();
  calls[1]!.land(2);
  calls[2]!.land(2);
  await Promise.resolve();
  expect(scheduler.rates.map(r => r?.playouts)).toEqual([2, 2]);
  game.jumpTo(1);
  pump();
  calls[3]!.land(2);
  await Promise.resolve();
  expect(scheduler.rates[1]).toMatchObject({ playouts: 4, wins: [4, 0], elapsedMs: 10 });
  scheduler.setBudget({ ...budget, playouts: 4, movePlayouts: 200 });
  pump();
  expect(scheduler.rates[1]).toBeUndefined();
});
