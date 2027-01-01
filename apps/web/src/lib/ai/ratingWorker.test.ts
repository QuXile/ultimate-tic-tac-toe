import { expect, it, vi } from 'vitest';
import { gameRule, type RatingAnalysis, type RatingOptions } from '@uttt/core';
import { enqueue, initialBasis } from './initialAnalysis';
import { RatingWorker } from './ratingWorker';

const options: RatingOptions = {
  method: { engine: 'mcts', strategy: 'auto', iterations: 512, weakIterations: 16 },
  proofNodes: 10_000, stepMs: 120, totalMs: 0, share: 0, goal: 'steps',
};
const raw: RatingAnalysis = {
  nodes: 100, elapsedMs: 12, units: 128, weakUnits: 16, proved: 1,
  choices: [
    { id: 0, low: 1, high: 1, steps: 7, exact: true, score: 1, estimate: .45, rates: [.45, 0, .55] },
    { id: 1, low: 0, high: 1, exact: false, score: .5, estimate: .5, rates: [.4, .2, .4] },
  ],
};

function setup() {
  const host = {
    prepare: vi.fn(async () => {}),
    analyze: vi.fn(async () => raw),
    recheck: vi.fn(() => ({ result: Promise.resolve(raw), cancel: vi.fn() })),
    extend: vi.fn(async () => null),
    cancel: vi.fn(),
    dispose: vi.fn(),
  };
  const make = vi.fn(() => host);
  const position = vi.fn(() => gameRule.create(gameRule.defaults()));
  const worker = new RatingWorker(make, position, () => ({ goal: 'steps' }));
  const run = (cached = false) => worker.initial(enqueue(1, performance.now()), options,
    cached ? { raw, basis: initialBasis(options), goal: 'steps' } : undefined,
    cached, () => 120, () => true, () => {});
  return { host, worker, run, position, make };
}

it('准备期间切换分支不启动旧任务，普通中断复用宿主，离开对局释放后再建', async () => {
  const { host, worker, run, position, make } = setup();
  const first = run();
  worker.interrupt();
  expect(await first).toBeUndefined();
  expect(host.cancel).toHaveBeenCalledOnce();
  expect(position).not.toHaveBeenCalled();
  expect(host.analyze).not.toHaveBeenCalled();
  expect((await run())?.raw).toBe(raw);
  expect(make).toHaveBeenCalledOnce();
  worker.interrupt(undefined, true);
  expect(host.dispose).toHaveBeenCalledOnce();
  expect((await run())?.raw).toBe(raw);
  expect(make).toHaveBeenCalledTimes(2);
});

it('重新估算只跑估计，保留胜负和步数，不污染下一步使用的预算', async () => {
  const { host, run } = setup();
  host.analyze.mockResolvedValueOnce({ ...raw, nodes: 0, proved: 0, choices: raw.choices.map(c =>
    ({ ...c, low: 0, high: 1, exact: false, steps: undefined, score: c.estimate })) });
  const result = await run(true);
  expect(result?.timing.pass).toBe('estimate');
  expect(result?.raw.choices.find(c => c.id === 0)).toMatchObject({ low: 1, high: 1, steps: 7, estimate: .45 });
  expect(host.prepare).toHaveBeenCalledWith({ ...options, proofNodes: 0 }, false);
  expect(options.proofNodes).toBe(10_000);
});

it('计算结束后切走又回到同一分支，已取消的复查结果仍不可发布', async () => {
  const { worker, host } = setup();
  const job = worker.extend({ row: { step: 1, prefix: '', raw, visible: raw }, ms: 100, units: 256 }, options);
  worker.interrupt();
  expect(await job).toBeUndefined();
  expect(host.recheck.mock.results[0]!.value.cancel).toHaveBeenCalledOnce();
});
