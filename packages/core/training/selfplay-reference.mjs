import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { configuration as standard } from './corpus.mjs';
import { configuration as local } from './scoring.mjs';
import { buildNative, nativeSearch } from './native.mjs';
import { coreModule, reference, workerCount } from './reference.mjs';

if (isMainThread) assert(['standard', 'local-lines', undefined].includes(process.argv[4]), '该规则暂不支持自弈');
const scoring = isMainThread ? process.argv[4] === 'local-lines' : workerData.scoring;
const source = isMainThread ? coreModule() : workerData.source;
const core = await import(source);
const { initial, advance } = reference(core, scoring ? { plan: { rule: 'scoring-uttt' } } : {});

async function serve(algorithm, iterations) {
  assert(Number.isInteger(iterations) && iterations >= 1 && iterations <= core.STRONGEST.iterations);
  const plan = (scoring ? local : standard)(source, core, 'native');
  const count = process.env.UTTT_WORKERS ? workerCount() : Math.min(6, workerCount());
  const workers = [];
  try {
    const native = buildNative(plan);
    await Promise.all(Array.from({ length: count }, async () => {
      const w = new Worker(new URL(import.meta.url), { workerData: { source, native, iterations, scoring, algorithm } });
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
    const m = await search(s, +(workerData.algorithm === 'mcts'), core.createRng(seed), workerData.iterations, workerData.iterations);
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
