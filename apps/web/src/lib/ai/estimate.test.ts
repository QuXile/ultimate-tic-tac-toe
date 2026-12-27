import { afterEach, expect, it, vi } from 'vitest';
import { FAIRNESS_BATCH, Session, gameRule as rule, type EstimateHost, type EstimateRequest, type WinRateEstimate } from '@uttt/core';
import { EstimateScheduler } from './estimate';
import { Analysis } from './fairness';
import { masksForStarts, rankOpenings } from '../decide/opening';
import { openingScore, rateViewOf } from '../decide/rate';

vi.mock('../../../models/catalog', () => ({ isSymmetricModel: (id: string) => id === 'symmetric' }));

const settings = rule.defaults();
const budget = { playouts: 20, timeLimitMs: 0 };
afterEach(() => { vi.useRealTimers(); });

function pending() {
  const calls: { request: EstimateRequest; resolve: (value: WinRateEstimate) => void; land(n: number, wins?: number): void; fail(): void; cancel: () => void }[] = [];
  const createHost = (): EstimateHost => ({
    dispose() {},
    estimate(request) {
      const cancel = vi.fn();
      const result = new Promise<WinRateEstimate>((resolve, reject) => {
        calls.push({
          request, cancel, resolve, fail: () => reject(new Error('搜索中断')),
          land: (n, wins = n) => resolve({ playouts: n, wins: [wins, n - wins], draws: 0, plies: n, elapsedMs: 5, truncated: false, decided: false }),
        });
      });
      return { result, cancel };
    },
  });
  return { calls, createHost };
}

const quick = { playouts: FAIRNESS_BATCH, timeLimitMs: 0 };
const prediction = {
  engine: 'value', probabilities: [.5, .25, .25], visits: 1, elapsedMs: 1,
  model: 'v1', proven: false, playouts: 0, decided: false,
} as const;

it('规则变化与暂停会取消旧任务，同一设置沿用已完成的采样，失败时停止计时', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('fairness', createHost, 123);
  const watch = () => meter.watch(rule, settings, quick, .01);
  const count = () => meter.snapshot().points[0]?.tally.playouts;
  watch();
  await vi.advanceTimersByTimeAsync(300);
  expect(calls[0]!.request.budget).toEqual(quick);
  calls[0]!.land(21);
  await vi.advanceTimersByTimeAsync(100);
  meter.stop();
  const before = meter.snapshot();
  expect(before).toMatchObject({ state: 'paused', elapsedMs: 400 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(meter.snapshot()).toEqual(before);
  watch();
  await vi.advanceTimersByTimeAsync(300);
  expect(calls[2]!.request.rngSeed).not.toBe(calls[0]!.request.rngSeed);
  calls[1]!.land(77);
  calls[2]!.land(9);
  await Promise.resolve();
  expect(count()).toBe(30);
  meter.watch(rule, { ...settings, routing: 'opposite' }, quick, .01);
  expect(count()).toBe(0);
  watch();
  expect(count()).toBe(30);
  meter.watch(rule, settings, { playouts: 2, timeLimitMs: 0, movePlayouts: 500 }, .01);
  expect(count()).toBe(0);
  await vi.advanceTimersByTimeAsync(300);
  calls.at(-1)!.fail();
  await vi.advanceTimersByTimeAsync(900);
  expect(meter.snapshot()).toMatchObject({ state: 'failed', elapsedMs: 300 });
  meter.stop(true);
  expect(meter.snapshot()).toMatchObject({ state: 'idle', points: [], elapsedMs: 0 });
});

it('抽样误差小但批次间波动大时不停止，稳定后不再调用，收紧目标可接着采样', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('fairness', createHost);
  const watch = (goal: number) => meter.watch(rule, settings, quick, goal);
  watch(.05);
  for (let i = 0; i < 13; i++) {
    await vi.advanceTimersToNextTimerAsync();
    calls[i]!.land(2000, i % 2 ? 0 : 2000);
  }
  await Promise.resolve();
  expect(meter.snapshot().settled).toBe(0);
  for (let i = 13; i < 250 && !meter.snapshot().settled; i++) {
    await vi.advanceTimersToNextTimerAsync();
    calls[i]!.land(2000, 1000);
    await Promise.resolve();
  }
  const done = meter.snapshot();
  expect(done.state).toBe('complete');
  watch(.05);
  expect(vi.getTimerCount()).toBe(0);
  watch(.005);
  expect(meter.snapshot()).toMatchObject({ state: 'running', points: done.points });
  meter.stop();
});

it('切回目标时核对最近三次完整检查和当前读数，稳定可立即停止，近期偏移则继续', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('fairness', createHost);
  const watch = (goal: number) => meter.watch(rule, settings, quick, goal);
  async function sampleUntil(batches: number, wins = 1024) {
    for (let i = calls.length; i < batches; i++) {
      await vi.advanceTimersToNextTimerAsync();
      calls[i]!.land(2048, wins);
    }
    await Promise.resolve();
  }
  watch(0);
  await sampleUntil(12);
  watch(.01);
  expect(meter.snapshot().state).toBe('running');
  watch(0);
  await sampleUntil(344);
  watch(.01);
  expect(meter.snapshot()).toMatchObject({ state: 'complete', points: [{ tally: { playouts: 704_512 } }] });
  expect(vi.getTimerCount()).toBe(0);
  watch(0);
  await sampleUntil(414, 1152);
  watch(.01);
  expect(meter.snapshot().state).toBe('running');
  meter.stop();
});

it('开局预测只做一次，换边对弈另计，切换模型后忽略迟到的结果', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('fairness', createHost);
  const neural = { mode: 'verify', model: 'v1', visits: 8, exploration: 1.5 } as const;
  const budget = { neural, timeLimitMs: 0, playouts: 2 };
  meter.watch(rule, settings, budget, .01);
  await vi.advanceTimersToNextTimerAsync();
  expect(calls[0]!.request.budget.neural?.mode).toBe('value');
  calls[0]!.resolve(prediction);
  await vi.advanceTimersToNextTimerAsync();
  expect(calls[1]!.request.budget).toEqual(budget);
  calls[1]!.land(2);
  await vi.advanceTimersToNextTimerAsync();
  const point = meter.snapshot().points[0]!;
  expect(point.tally.playouts).toBe(2);
  expect(rateViewOf(point.prediction, null).title).not.toContain('抽样误差');
  meter.watch(rule, settings, { ...budget, neural: { ...neural, model: 'v2' } }, .01);
  calls[2]!.land(2);
  await Promise.resolve();
  expect(meter.snapshot().covered).toBe(0);
  meter.stop();
});

it('热力图预测覆盖全部起点，切换限制和清空选格不影响采样或模型输入', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('heatmap', createHost);
  const config = { ...settings, cols: 2, rows: 2 };
  const neural = { mode: 'value', model: 'v1', visits: 1, exploration: 1.5 } as const;
  const watch = (firstCells: string, firstBoards = '*') => meter.watch(rule, { ...config, firstBoards, firstCells }, { ...budget, neural }, 0);
  watch('2x2:0,1,0,8');
  for (let i = 0; i < 16; i++) {
    await vi.advanceTimersToNextTimerAsync();
    if (i === 3) watch('side', 'center');
    if (i === 6) watch('2x2:0,0,0,0');
    const { request, cancel, resolve } = calls[i]!;
    expect(cancel).not.toHaveBeenCalled();
    expect(request.settings).toMatchObject({ firstBoards: '*', firstCells: '*' });
    const state = request.state as ReturnType<typeof rule.create>;
    expect(state.cells.findIndex(v => v !== 0)).toBe(i);
    resolve(prediction);
  }
  await Promise.resolve();
  watch('*');
  expect(meter.snapshot()).toMatchObject({ state: 'complete', covered: 16, settled: 16 });
  expect(openingScore(meter.snapshot().points[15]!.prediction!)).toBe(.625);
  expect(vi.getTimerCount()).toBe(0);
  meter.stop();
});

it('对称模型只预测 15 组，排名覆盖所有格，换边验证仍逐格采样', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('heatmap', createHost);
  const neural = { mode: 'value', model: 'symmetric', visits: 1, exploration: 1.5 } as const;
  meter.watch(rule, settings, { ...budget, neural }, 0);
  const { groups } = meter.snapshot();
  expect(groups).toHaveLength(15);
  for (const [i, cells] of groups.entries()) {
    await vi.advanceTimersToNextTimerAsync();
    calls[i]!.resolve({
      ...prediction, model: neural.model, probabilities: cells.includes(0) ? [.75, .25, 0] as const : prediction.probabilities,
    });
  }
  await Promise.resolve();
  const done = meter.snapshot();
  expect(done).toMatchObject({ state: 'complete', covered: 81, settled: 81 });
  expect(done.points.every(p => p.tally.playouts === 0)).toBe(true);
  expect(rankOpenings(rule.grid(settings), done).best).toEqual([0, 20, 60, 80]);
  meter.watch(rule, settings, { ...budget, neural: { ...neural, mode: 'verify' } }, 0);
  expect(meter.snapshot().groups).toHaveLength(81);
  meter.stop();
});

it('首步按规则对称性采样，推荐包含全部并列起点，按宫号和格号应用', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('heatmap', createHost);
  meter.watch(rule, { ...settings, firstCells: 'center' }, quick, 0);
  const { groups, symmetry } = meter.snapshot();
  expect(groups).toHaveLength(15);
  expect(symmetry[4]).toEqual([4, 22, 58, 76]);
  const wins: Record<number, number> = { 0: 70, 40: 70, 4: 53, 36: 47 };
  for (const [i, group] of groups.entries()) {
    await vi.advanceTimersToNextTimerAsync();
    calls[i]!.land(100, wins[group[0]!] ?? 60);
  }
  await Promise.resolve();
  const grid = rule.grid(settings);
  const { best, even, local } = rankOpenings(grid, meter.snapshot());
  expect(best).toEqual([0, 20, 40, 60, 80]);
  expect(even).toEqual([4, 22, 36, 38, 42, 44, 58, 76]);
  expect(local[0]).toEqual([4]);
  expect(masksForStarts(grid, even)).toEqual([16, 0, 16, 0, 325, 0, 16, 0, 16]);
  meter.stop();
});

it('热力图逐组达标后停止，切到持续评估会沿用样本并重新遍历所有组', async () => {
  vi.useFakeTimers();
  const { calls, createHost } = pending();
  const meter = new Analysis('heatmap', createHost);
  const config = { ...settings, cols: 2, rows: 2, firstCells: '2x2:1,0,0,0' };
  const watch = (goal: number) => meter.watch(rule, config, { playouts: 256, timeLimitMs: 0 }, goal);
  watch(.02);
  const counts = new Map<number, number>();
  for (let i = 0; i < 150 && meter.snapshot().state !== 'complete'; i++) {
    await vi.advanceTimersToNextTimerAsync();
    const call = calls[i]!;
    const state = call.request.state as ReturnType<typeof rule.create>;
    const cell = state.cells.findIndex(v => v !== 0);
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
    call.land(256, cell === 0 ? 128 : 256);
    await Promise.resolve();
  }
  const done = meter.snapshot();
  expect(done).toMatchObject({ state: 'complete', settled: 16 });
  expect(counts.size).toBeGreaterThan(1);
  expect(counts.size).toBeLessThan(16);
  expect(counts.get(0)).toBeGreaterThan(13);
  expect([...counts].filter(([i]) => i !== 0).every(([, n]) => n === 13)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  watch(0);
  expect(meter.snapshot()).toMatchObject({ state: 'running', settled: 0, points: done.points });
  for (let i = 0; i < counts.size; i++) {
    await vi.advanceTimersToNextTimerAsync();
    calls.at(-1)!.land(256);
  }
  await Promise.resolve();
  const next = meter.snapshot();
  expect(next.points.every((p, i) => p.tally.playouts === done.points[i]!.tally.playouts + 256)).toBe(true);
  watch(.04);
  expect(meter.snapshot()).toMatchObject({ state: 'running', settled: 12 });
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
  scheduler.setBudget({ ...budget, playouts: 6, movePlayouts: 100 });
  pump();
  expect(scheduler.rates[1]).toMatchObject({ playouts: 4, targetGames: 6 });
  calls[4]!.land(2);
  await Promise.resolve();
  expect(scheduler.rates[1]?.playouts).toBe(6);
  scheduler.setBudget({ ...budget, playouts: 4, movePlayouts: 200 });
  pump();
  expect(scheduler.rates[1]).toBeUndefined();
});
