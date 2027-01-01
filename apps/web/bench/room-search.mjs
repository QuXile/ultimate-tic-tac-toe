// 只测本地房间 AI，不监听端口，不访问玩家存档。
import { availableParallelism } from 'node:os';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { bundleUrl } from './engine.mjs';
import { searchThread } from './search-thread.mjs';
import { define, modelDir } from '../models/build.ts';

const { values } = parseArgs({ options: {
  rooms: { type: 'string', default: '4' }, turns: { type: 'string', default: '4' },
  cores: { type: 'string', default: String(availableParallelism()) },
  seed: { type: 'string', default: '92913' }, paths: { type: 'string' },
  lifecycle: { type: 'boolean' },
  dual: { type: 'boolean' }, unrestricted: { type: 'boolean' }, separate: { type: 'boolean' },
} });
const rooms = Number(values.rooms), turns = Number(values.turns), cores = Number(values.cores);
const seed = Number(values.seed);
if (!Number.isSafeInteger(seed)) throw Error('请检查 --seed。');
const paths = values.paths && JSON.parse(readFileSync(values.paths, 'utf8')).filter(row => row.length >= turns);
if (paths && paths.length < rooms) throw Error('没有足够的标准棋谱。');
if (![rooms, turns, cores].every(x => Number.isInteger(x) && x >= 1) || rooms > 16 || turns > 81) {
  throw Error('请检查 --rooms（1 至 16）、--turns（1 至 81）与 --cores。');
}
const url = await bundleUrl('.', `
  // 仅评测包固定每个局面的随机流，不依赖线程分配或到达次序。
  import { gameRule, createRng } from '@uttt/core';
  for (const ai of gameRule.ais) {
    const create = ai.create;
    ai.create = (settings, ctx) => ({ selectMove(s, p) {
      const rng = createRng(s.cells.reduce((n, mark) => Math.imul(n, 31) + mark, ${seed}));
      return create(settings, ctx, rng).selectMove(s, p);
    } });
  }
  export { AIWorkerPool, runSearchWorker } from '@uttt/core';
  export { modelLoader } from './apps/web/models/loader';
  export { RoomSearchQueue } from './apps/web/lan/searchQueue';
`, define);
const { AIWorkerPool, RoomSearchQueue, WorkerAIHost, gameRule: game } = await import(url);
const queue = new RoomSearchQueue(cores);
const start = performance.now(), initial = process.memoryUsage.rss();
let peak = initial, active = 0, maximum = 0, created = 0;
const track = () => { peak = Math.max(peak, process.memoryUsage.rss()); };
const timer = setInterval(track, 10);
const stopping = [];
const samples = [], waits = [], starts = new WeakMap();
const reused = { mcts: 0, minimax: 0 };
function createChannel() {
  created++;
  const channel = searchThread(url, modelDir, null, done => stopping.push(done));
  const { send, listen } = channel;
  return {
    ...channel,
    send(message) {
      const r = message.request;
      send({ ...message, request: { ...r, settings: { ...r.settings, noteInfo: true } } });
    },
    listen(handlers) {
      return listen({ ...handlers, onMessage(data) {
        if (data.note?.includes('沿用')) reused[data.note.startsWith('MCTS') ? 'mcts' : 'minimax']++;
        handlers.onMessage(data);
      } });
    },
  };
}
const pool = values.separate || values.unrestricted ? null : new AIWorkerPool(Math.max(4, queue.capacity), createChannel);
const host = () => {
  const local = pool?.host(game.meta.id) ?? new WorkerAIHost({ ruleId: game.meta.id, createChannel });
  const measured = {
    request(request) {
      if (starts.has(request)) waits.push(performance.now() - starts.get(request));
      const cost = request.aiId === 'dual' ? 2 : 1;
      active += cost;
      maximum = Math.max(maximum, active);
      const job = local.request(request);
      return { result: job.result.finally(() => active -= cost), cancel: job.cancel };
    },
    dispose() { local.dispose(); },
  };
  return values.unrestricted ? measured : queue.attach(measured);
};
const players = Array.from({ length: rooms }, host);
const aiId = values.dual ? 'dual' : 'mcts';
const settings = { iterations: 16384, budget: 'work', ...(values.dual ? { depth: 8, nodeLimit: 150000 } : {}) };
const ruleSettings = game.defaults();
try {
  await Promise.all(players.map(async (player, room) => {
    let state = game.create(ruleSettings);
    for (let turn = 0; turn < turns && !state.settled; turn++) {
      const at = performance.now();
      const request = { aiId, settings, state, ruleSettings, player: state.current };
      starts.set(request, at);
      const move = await player.request(request).result;
      if (!move || !game.legal(state, state.grid).some(m => m.board === move.board && m.cell === move.cell))
        throw Error('没有得到合法落点。');
      samples.push({ room, turn, elapsed: performance.now() - at });
      const id = paths?.[room]?.[turn];
      state = game.apply(state, state.grid, id == null ? move : { board: Math.floor(id / 9), cell: id % 9 });
      track();
    }
  }));
  const elapsed = Math.round(performance.now() - start);
  const quantile = (a, q = .95) => Math.round(a.sort((x, y) => x - y)[Math.ceil(a.length * q) - 1]);
  const duration = samples.map(s => s.elapsed);
  const report = { rooms, turns, aiId, cores, seed, fixed: !!paths, pooled: !!pool,
    capacity: values.unrestricted ? null : queue.capacity,
    maximum, created, elapsed, samples: duration.length, p50: quantile(duration, .5), p95: quantile(duration),
    cold95: quantile(samples.filter(s => s.turn < 2).map(s => s.elapsed)),
    warm95: quantile(samples.filter(s => s.turn >= 2).map(s => s.elapsed)), wait95: quantile(waits), reused,
    peakMiB: Math.round(peak / 2 ** 20), growthMiB: Math.round((peak - initial) / 2 ** 20) };
  if (values.lifecycle) {
    const state = game.create(ruleSettings);
    const request = { aiId, settings: { ...settings, iterations: 8000000 }, state, ruleSettings, player: 0 };
    const jobs = players.map(p => p.request(request));
    await delay(10);
    const at = performance.now();
    for (const job of jobs) job.cancel();
    if ((await Promise.all(jobs.map(j => j.result))).some(m => m !== null)) throw Error('取消后仍返回落点');
    report.cancelled = jobs.length;
    if (!await players[0].request({ ...request, settings }).result) throw Error('取消后没有恢复');
    report.resumeMs = Math.round(performance.now() - at);
    await delay(61000);
    await Promise.all(stopping);
    report.idleMiB = Math.round(process.memoryUsage.rss() / 2 ** 20);
    report.live = created - stopping.length;
  }
  console.log(JSON.stringify(report));
} finally {
  clearInterval(timer);
  for (const player of players) player.dispose();
  await Promise.all(stopping);
}
