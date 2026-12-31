// 只测本地房间 AI，不监听端口，不访问玩家存档。
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { bundleUrl } from './engine.mjs';
import { searchThread } from './search-thread.mjs';
import { define, modelDir } from '../models/build.ts';

const { values } = parseArgs({ options: {
  rooms: { type: 'string', default: '4' }, turns: { type: 'string', default: '4' },
  cores: { type: 'string', default: String(availableParallelism()) },
  dual: { type: 'boolean' }, unrestricted: { type: 'boolean' }, separate: { type: 'boolean' },
} });
const rooms = Number(values.rooms), turns = Number(values.turns), cores = Number(values.cores);
if (![rooms, turns, cores].every(x => Number.isInteger(x) && x >= 1) || rooms > 16 || turns > 81) {
  throw Error('请检查 --rooms（1 至 16）、--turns（1 至 81）与 --cores。');
}
const url = await bundleUrl('.', `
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
const samples = [];
function createChannel() {
  created++;
  return searchThread(url, modelDir, null, done => stopping.push(done));
}
const pool = values.separate || values.unrestricted ? null : new AIWorkerPool(Math.max(4, queue.capacity), createChannel);
const host = () => {
  const local = pool?.host(game.meta.id) ?? new WorkerAIHost({ ruleId: game.meta.id, createChannel });
  const measured = {
    request(request) {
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
      const move = await player.request({ aiId, settings, state, ruleSettings, player: state.current }).result;
      if (!move || !game.legal(state, state.grid).some(m => m.board === move.board && m.cell === move.cell))
        throw Error('没有得到合法落点。');
      samples.push({ room, turn, elapsed: performance.now() - at });
      state = game.apply(state, state.grid, move);
      track();
    }
  }));
  const elapsed = Math.round(performance.now() - start);
  const duration = samples.map(s => s.elapsed).sort((a, b) => a - b);
  console.log(JSON.stringify({ rooms, turns, aiId, cores, pooled: !!pool, capacity: values.unrestricted ? null : queue.capacity,
    maximum, created, elapsed, samples: duration.length, p50: Math.round(duration[Math.ceil(duration.length / 2) - 1]),
    p95: Math.round(duration[Math.ceil(duration.length * .95) - 1]), peakMiB: Math.round(peak / 2 ** 20),
    growthMiB: Math.round((peak - initial) / 2 ** 20) }));
} finally {
  clearInterval(timer);
  for (const player of players) player.dispose();
  await Promise.all(stopping);
}
