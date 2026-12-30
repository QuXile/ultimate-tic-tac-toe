import { expect, it, vi } from 'vitest';
import { gameRule as rule } from '../rules';
import { scoring } from '../test/game';
import { refineAnalysis } from '../review';
import { WorkerAIHost, WorkerEstimateHost, WorkerRatingHost, type WorkerChannel } from './workerHost';
import { runSearchWorker, type WorkerScope } from './worker';

const ruleId = rule.meta.id;
const settings = scoring;
const state = rule.create(settings);
const moves = rule.legal(state, rule.grid(settings));
const search = { state, player: state.current, settings: { budget: 'time', timeLimitMs: 100, noteInfo: true }, aiId: 'dual' };

function local(load?: Parameters<typeof runSearchWorker>[1]) {
  const channels: WorkerChannel[] = [];
  const createChannel = (): WorkerChannel => {
    let dispatch!: Parameters<WorkerScope['addEventListener']>[1];
    let reply!: (data: unknown) => void;
    runSearchWorker({
      addEventListener: (_, callback) => { dispatch = callback; },
      postMessage: message => queueMicrotask(() => reply(message)),
    }, load);
    const channel: WorkerChannel = {
      send: data => queueMicrotask(() => dispatch({ data })),
      listen: ({ onMessage }) => { reply = onMessage; return () => {}; },
      terminate: () => { channels.splice(channels.indexOf(channel), 1); },
    };
    channels.push(channel);
    return channel;
  };
  return { ruleId, createChannel, channels };
}

it('混合决策同时发出两次搜索，单引擎沿用通道，备注随对应的走法返回', async () => {
  const env = local();
  const host = new WorkerAIHost(env);
  const duel = host.request(search);
  expect(env.channels).toHaveLength(2);
  expect(moves).toContainEqual(await duel.result);
  expect(duel.note).toMatch(/MCTS.*Minimax/);
  const next = host.request({ ...search, aiId: 'mcts' });
  duel.cancel();
  expect(moves).toContainEqual(await next.result);
  expect(next.note).not.toContain('Minimax');
  host.dispose();
  expect(env.channels).toHaveLength(0);
});

it('换座后，已取消的搜索不能把走法或备注交给下一手', async () => {
  const env = local();
  const host = new WorkerAIHost(env);
  const old = host.request({ ...search, aiId: 'mcts' });
  const channel = env.channels[0];
  const next = host.request({ ...search, aiId: 'minimax', settings: { budget: 'work', depth: 2 } });
  expect(await old.result).toBeNull();
  expect(moves).toContainEqual(await next.result);
  expect(next.note).toBeUndefined();
  expect(env.channels[0]).toBe(channel);
  const random = host.request({ ...search, aiId: 'random' });
  random.cancel();
  expect(await random.result).toBeNull();
  expect(moves).toContainEqual(await host.request({ ...search, aiId: 'random' }).result);
  host.dispose();
});

it('评级并行与顺序求解覆盖相同的合法落点，取消不能提交半步结果', async () => {
  const env = local();
  const host = new WorkerRatingHost(env, settings);
  const options = {
    method: { engine: 'mcts', strategy: 'auto', iterations: 256, weakIterations: 32 },
    proofNodes: 1_000, share: 0, stepMs: 0, totalMs: 0,
  } as const;
  await host.prepare(options, true);
  const proof = await host.analyze(state, options, 0, true);
  expect(env.channels).toHaveLength(1);
  expect(proof.nodes).toBeGreaterThan(0);
  expect(proof.units).toBe(0);
  const seed = proof.choices[0]!;
  const added = await host.extend(state, seed, 'steps', 5);
  expect(added?.bounds[seed.id]).toBeDefined();
  expect(env.channels).toHaveLength(1);
  await host.prepare(options);
  const a = await host.analyze(state, options, 0);
  expect(env.channels).toHaveLength(2);
  expect(a.choices.map(c => c.id).sort()).toEqual(moves.map(m => m.board * state.grid.cells + m.cell).sort());
  expect(a.choices.every(c => c.weak !== undefined && c.estimate !== undefined && !c.exact)).toBe(true);
  const b = await host.analyze(state, { ...options, share: .5 }, 0);
  expect(b.choices.map(c => c.id).sort()).toEqual(a.choices.map(c => c.id).sort());
  for (const c of b.choices) expect(c.rates?.reduce((sum, p) => sum + p, 0)).toBeCloseTo(1, 12);
  // 只有一手时不比较损失，但仍需给走完这手后的棋盘提供胜和负。
  const forced = rule.create({ ...settings, firstBoards: 'center', firstCells: 'center' });
  const only = await host.analyze(forced, { ...options, proofNodes: 0 }, 0);
  expect(only.choices).toHaveLength(1);
  expect(only.choices[0]!.rates).toHaveLength(3);
  const task = host.analyze(state, options, 0);
  host.dispose();
  await expect(task).rejects.toThrow('已取消');
  expect(env.channels).toHaveLength(0);
});

it('评级仅在通道冷启动时预热，空闲回收后在下一手计时前重建', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const env = local(), host = new WorkerRatingHost(env, settings);
  const options = {
    method: { engine: 'mcts', strategy: 'auto', iterations: 256, weakIterations: 32 },
    proofNodes: 1_000, share: 0, stepMs: 50, totalMs: 0,
  } as const;
  try {
    await host.prepare(options);
    const seed = { id: moves[0]!.board * state.grid.cells + moves[0]!.cell, low: 0, high: 1 };
    await host.extend(state, seed, 'steps', 10);
    const sends = env.channels.map(channel => vi.spyOn(channel, 'send'));
    await host.prepare(options);
    for (const send of sends) expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(env.channels).toHaveLength(0);
    await host.prepare({ ...options, proofNodes: 0 });
    expect(env.channels).toHaveLength(1);
    await host.prepare(options);
    expect(env.channels).toHaveLength(2);
    const next = vi.spyOn(env.channels[1]!, 'send');
    const mirror = state.grid.cells ** 2 - 1 - seed.id;
    const resumed = await host.extend(state, { ...seed, id: mirror }, 'steps', 5);
    expect(resumed?.bounds[mirror]).toBeDefined();
    expect(next.mock.calls[0]?.[0]).toMatchObject({ request: { candidate: { trail: expect.any(Uint8Array) } } });
  } finally {
    host.dispose();
    vi.useRealTimers();
  }
});

it('空闲复查只发布同强度的整轮估计，保留初看、求解证据与初评用时，前台可中断', async () => {
  const host = new WorkerRatingHost(local(async () => async ({ cells }) =>
    ({ wdl: Float32Array.of(0, .1, .2), policy: new Float32Array(cells.length) })), settings);
  for (const method of [
    { engine: 'mcts', strategy: 'auto', iterations: 256, weakIterations: 32 },
    { engine: 'gnn', model: 'test', visits: 4, symmetric: true, exploration: 1 },
  ] as const) {
    const options = { method, proofNodes: 0, share: 0, stepMs: 0, totalMs: 0 };
    const first = await host.analyze(state, options, 0);
    const bounds: [number, number, number][] = [];
    bounds[first.choices[0]!.id] = [.5,.5,20];
    const previous = refineAnalysis(first, { nodes: 1, bounds });
    const units = previous.units * 2;
    const cancelled = host.recheck(state, options, previous, units, 5000);
    cancelled.cancel();
    expect(await cancelled.result).toBeNull();
    expect(await host.recheck(state, options, previous, units, 0).result).toBe(previous);
    const next = await host.recheck(state, options, previous, units, 5000).result;
    expect(next).toMatchObject({ units, weakUnits: first.weakUnits, elapsedMs: first.elapsedMs });
    for (const c of next!.choices) {
      const old = previous.choices.find(v => v.id === c.id)!;
      expect(c.weak).toBe(old.weak);
      expect(c.impressions).toEqual(old.impressions);
      expect(c.second).toBeDefined();
      expect(c.steps).toEqual(old.steps);
    }
  }
  host.dispose();
});

it('估算中断或失败后，后续请求按原顺序收到自己的样本', async () => {
  const host = new WorkerEstimateHost(local());
  const request = (playouts: number, s = state) => host.estimate({ state: s, settings, budget: { playouts, timeLimitMs: 0 } });
  const first = request(1);
  const removed = request(2);
  const broken = request(3, null!);
  const last = request(4);
  removed.cancel();
  first.cancel();
  expect(await first.result).toBeNull();
  expect(await removed.result).toBeNull();
  await expect(broken.result).rejects.toThrow();
  expect((await last.result)?.playouts).toBe(4);
  expect(host.pendingCount).toBe(0);
  host.dispose();
});
