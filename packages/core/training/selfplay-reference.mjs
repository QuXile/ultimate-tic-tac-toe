import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { arenaRules } from './arena.mjs';
import { buildNative, nativeSearch } from './native.mjs';
import { coreModule, reference, workerCount } from './reference.mjs';

const domain = isMainThread ? process.argv[4] ?? 'standard' : workerData.domain;
const { preset, configure } = arenaRules(domain);
const source = isMainThread ? coreModule() : workerData.source;
const core = await import(source);
const { initial, advance } = reference(core, { plan: { rule: preset } });

async function serve(algorithm, iterations) {
  assert(Number.isInteger(iterations) && iterations >= 1 && iterations <= core.STRONGEST.iterations);
  const plan = configure(source, core, 'native');
  const count = process.env.UTTT_WORKERS ? workerCount() : Math.min(6, workerCount());
  const workers = [];
  try {
    const native = buildNative(plan);
    await Promise.all(Array.from({ length: count }, async () => {
      const w = new Worker(new URL(import.meta.url), { workerData: { source, native, iterations, domain, algorithm, strategy: plan.strategy } });
      workers.push(w);
      await once(w, 'message');
    }));
    console.log('{"ready":true}');
    for await (const line of createInterface({ input: process.stdin })) {
      const batch = JSON.parse(line), out = new Array(batch.length);
      let next = 0;
      await Promise.all(workers.map(async w => {
        while (next < batch.length) {
          const i = next++;
          w.postMessage(batch[i]);
          [out[i]] = await once(w, 'message');
        }
      }));
      console.log(JSON.stringify(out));
    }
  } finally {
    await Promise.all(workers.map(w => w.terminate()));
  }
}

if (!isMainThread) {
  const search = nativeSearch(core, workerData.native);
  await search(initial, 1, core.createRng(1), 0, 1);
  parentPort.on('message', async ({ moves, seed }) => {
    const s = moves.reduce(advance, initial);
    const m = await search(s, +(workerData.algorithm === 'mcts'), core.createRng(seed), workerData.iterations, workerData.iterations, undefined, workerData.strategy);
    parentPort.postMessage(m);
  });
  parentPort.postMessage(true);
} else {
  const [, , cmd, n] = process.argv;
  if (cmd === 'packet') {
    const input = new Int32Array(core.REQUEST_WORDS);
    core.writePosition(input, initial);
    process.stdout.write(new Uint8Array(input.buffer));
  } else if (cmd === 'mcts' || cmd === 'minimax') await serve(cmd, Number(n));
  else throw Error('未知任务 ' + cmd);
}
