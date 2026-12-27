import { parentPort, workerData } from 'node:worker_threads';
import { reference } from './reference.mjs';
import { makeStrata } from './strata.mjs';
import { nativeSearch } from './native.mjs';

const { source, plan, accelerator } = workerData;
const core = await import(source);
const prefix = makeStrata(core);
const { play } = reference(core, { plan, search: accelerator && nativeSearch(core, accelerator) });

parentPort.on('message', async index => {
  const { moves, ...meta } = prefix(index);
  const seed = plan.seed + index;
  const game = await play(moves, seed, plan.budget);
  parentPort.postMessage({ index, ...meta, ...game });
});
