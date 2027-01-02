import { expect, it, onTestFinished, vi } from 'vitest';
import { gameRule as rule } from '../rules';
import { scoring } from '../test/game';
import { refineAnalysis } from '../review';
import { WorkerAIHost, WorkerEstimateHost, WorkerRatingHost, type WorkerChannel } from './workerHost';
import { runSearchWorker, type WorkerScope } from './worker';
import { AIWorkerPool } from './aiWorkerPool';

const ruleId = rule.meta.id;
const settings = scoring;
const state = rule.create(settings);
const moves = rule.legal(state, rule.grid(settings));
const rating = {
  method: { engine: 'mcts', strategy: 'auto', iterations: 256, weakIterations: 32 },
  proofNodes: 1_000, share: 0, stepMs: 0, totalMs: 0,
} as const;
const seed = { id: moves[0]!.board * state.grid.cells + moves[0]!.cell, low: 0, high: 1 };
const search = { state, player: state.current, settings: { budget: 'time', timeLimitMs: 100, noteInfo: true }, aiId: 'mcts' };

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

function review(config = settings) {
  const env = local();
  const host = new WorkerRatingHost(env, config);
  onTestFinished(() => host.dispose());
  return { host, channels: env.channels };
}

// 让 Wasm 检查几次截止时刻再中断。繁忙时 5 毫秒的实际预算可能在首节点之前就已耗尽。
async function startTrail(host: WorkerRatingHost) {
  let tick = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => ++tick);
  try {
    const proof = await host.extend(state, seed, 'steps', 10);
    expect(proof?.nodes).toBeGreaterThan(0);
    expect(proof?.timedOut).toBe(true);
  } finally { clock.mockRestore(); }
}

it('房间换用同一线程时隔离棋手搜索树，关闭旧房间不影响新用户', async () => {
  // 空盘的对称首步只模拟一次。固定两手后的局面和随机源，让两组遇到同一棵可复用的子树。
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
  onTestFinished(() => random.mockRestore());
  const env = local();
  const pool = new AIWorkerPool(1, env.createChannel);
  const one = pool.host(ruleId), two = pool.host(ruleId);
  const reply = (s: typeof state, m: typeof moves[number]) => {
    const other = rule.apply(s, s.grid, m);
    return rule.apply(other, s.grid, rule.legal(other, s.grid)[0]!);
  };
  const options = { ...search, state: reply(state, moves[0]!), aiId: 'mcts',
    settings: { budget: 'work', iterations: 4096, noteInfo: true } };
  const moved = await one.request(options).result;
  const continuation = { ...options, state: reply(options.state, moved!) };
  const next = two.request(continuation);
  one.dispose();
  expect(env.channels).toHaveLength(1);
  expect(rule.legal(continuation.state, state.grid)).toContainEqual(await next.result);
  expect(next.note).not.toContain('沿用');
  expect(await two.request(options).result).toEqual(moved);
  const same = two.request(continuation);
  await same.result;
  expect(same.note).toContain('沿用');
  two.dispose();
  expect(env.channels).toHaveLength(0);
});

it('串行初评即使先解出全部结果，AI 仍完成自己的估算', async () => {
  const config = { ...settings, limit: 2, rows: 2, cols: 2 };
  const { host } = review(config);
  const initial = rule.create(config);
  const result = await host.analyze(initial, { ...rating, proofNodes: 10_000, share: 1 }, 0);
  expect(result.proved).toBe(result.choices.length);
  expect(result.units).toBeGreaterThan(0);
  expect(result.choices.every(c => c.second !== undefined)).toBe(true);
});

it('等候线程时被取消的房间不会收到别人的回包，也不会堵住后续房间', async () => {
  const env = local();
  const pool = new AIWorkerPool(1, env.createChannel);
  const hosts = Array.from({ length: 3 }, () => pool.host(ruleId));
  const [a, b, c] = hosts.map(h => h.request(search));
  b!.cancel();
  expect(await b!.result).toBeNull();
  expect(moves).toContainEqual(await a!.result);
  expect(moves).toContainEqual(await c!.result);
  expect(env.channels).toHaveLength(1);
  hosts.forEach(h => h.dispose());
  expect(env.channels).toHaveLength(0);
});

it('每席保留自己的搜索通道，旧句柄不取消下一手', async () => {
  const env = local();
  const host = new WorkerAIHost(env);
  const first = host.request(search);
  expect(moves).toContainEqual(await first.result);
  expect(first.note).toBeTruthy();
  const next = host.request(search);
  first.cancel();
  expect(moves).toContainEqual(await next.result);
  expect(env.channels).toHaveLength(1);
  const after = rule.apply(state, state.grid, moves[0]!);
  const reply = host.request({ ...search, state: after, player: after.current });
  expect(rule.legal(after, after.grid)).toContainEqual(await reply.result);
  expect(env.channels).toHaveLength(2);
  host.dispose();
  expect(env.channels).toHaveLength(0);
});

it('换座后，已取消的搜索不能把走法或备注交给下一手', async () => {
  const env = local();
  const host = new WorkerAIHost(env);
  const old = host.request(search);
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
  const options = rating;
  await host.prepare(options, true);
  const activity: boolean[] = [];
  const onEstimating = (active: boolean) => activity.push(active);
  const proof = await host.analyze(state, options, 0, true, onEstimating);
  expect(activity).toEqual([]);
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
  const b = await host.analyze(state, { ...options, share: .5 }, 0, false, onEstimating);
  expect(activity.splice(0)).toEqual([true, false]);
  expect(b.choices.map(c => c.id).sort()).toEqual(a.choices.map(c => c.id).sort());
  for (const c of b.choices) expect(c.rates?.reduce((sum, p) => sum + p, 0)).toBeCloseTo(1, 12);
  // 只有一手时不比较损失，但仍需给走完这手后的棋盘提供胜和负。
  const forced = rule.create({ ...settings, firstBoards: 'center', firstCells: 'center' });
  const only = await host.analyze(forced, { ...options, proofNodes: 0 }, 0);
  expect(only.choices).toHaveLength(1);
  expect(only.choices[0]!.rates).toHaveLength(3);
  const task = host.analyze(state, options, 0, false, onEstimating);
  host.dispose();
  await expect(task).rejects.toThrow('已取消');
  expect(activity).toEqual([true, false]);
  expect(env.channels).toHaveLength(0);
});

it('评级仅在通道冷启动时预热，空闲回收后在下一手计时前重建', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const { host, channels } = review();
  const options = { ...rating, stepMs: 50 };
  await host.prepare(options);
  await startTrail(host);
  const sends = channels.map(channel => vi.spyOn(channel, 'send'));
  await host.prepare(options);
  for (const send of sends) expect(send).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(channels).toHaveLength(0);
  await host.prepare({ ...options, proofNodes: 0 });
  expect(channels).toHaveLength(1);
  await host.prepare(options);
  expect(channels).toHaveLength(2);
  const next = vi.spyOn(channels[1]!, 'send');
  const mirror = state.grid.cells ** 2 - 1 - seed.id;
  const resumed = await host.extend(state, { ...seed, id: mirror }, 'steps', 5);
  expect(resumed?.bounds[mirror]).toBeDefined();
  expect(next.mock.calls[0]?.[0]).toMatchObject({ request: { candidate: { trail: expect.any(Uint8Array) } } });
});

it.each([true, false])('暂停后沿用已保存的求解路径，取消的串行初评不再启动估算，共享内存 %s', async shared => {
  vi.stubGlobal('crossOriginIsolated', shared);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { host, channels } = review();
  const options = { ...rating, share: .5, stepMs: 50 };
  await startTrail(host);
  // 下一次续算连首个节点都来不及展开时，也要保留上次的路径。
  expect((await host.extend(state, seed, 'steps', 0))?.nodes).toBe(0);
  const solver = channels[0];
  const old = host.analyze(state, options, 50);
  host.cancel();
  await expect(old).rejects.toThrow('已取消');
  await host.prepare(options, true);
  expect(channels).toHaveLength(1);
  expect(channels[0] === solver).toBe(shared);
  const send = vi.spyOn(channels[0]!, 'send');
  await host.extend(state, seed, 'steps', 5);
  expect(send.mock.calls[0]?.[0]).toMatchObject({ request: { candidate: { trail: expect.any(Uint8Array) } } });
  const result = await host.analyze(state, options, 0);
  expect(result.proofStop).toBe('nodes');
  expect(result.estimateMs).toBeGreaterThanOrEqual(0);
  expect(result.proofMs).toBeGreaterThanOrEqual(0);
});

it('空闲复查只发布同强度的整轮估计，保留初看、求解证据与初评用时，前台可中断', async () => {
  const host = new WorkerRatingHost(local(async () => async ({ cells }) =>
    ({ wdl: Float32Array.of(0, .1, .2), policy: new Float32Array(cells.length) })), settings);
  for (const method of [
    rating.method,
    { engine: 'gnn', model: 'test', visits: 4, symmetric: true, exploration: 1 },
  ] as const) {
    const options = { ...rating, method, proofNodes: 0 };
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
