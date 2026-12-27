import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { buildNative, nativeSearch } from './native.mjs';
import { configuration as standard } from './corpus.mjs';
import { configuration as scoring } from './scoring.mjs';
import { coreModule, pool, reference, workerCount } from './reference.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

if (isMainThread) {
  const [out, root] = process.argv.slice(2);
  const { config, id } = read(join(out, 'manifest.json'));
  assert(/^(standard|local-lines)\//.test(id), '该规则暂不支持教师对战');
  const { start, games, seed, first, second } = config;
  const starts = read(join(root, config.openings, 'openings.json'));
  assert(Array.isArray(starts) && Number.isInteger(start) && start >= 0);
  assert(games > 0 && games % 2 === 0 && games / 2 + start <= starts.length);
  const source = coreModule(), core = await import(source);
  for (const policy of [first, second]) {
    assert([0, 1, undefined].includes(policy.engine));
    for (const { depth, iterations } of [policy, ...(policy.after ? [policy.late] : [])]) {
      if (policy.engine !== 1) assert(Number.isInteger(depth) && depth > 0 && depth <= 81);
      if (policy.engine !== 0) assert(Number.isInteger(iterations) && iterations > 0 && iterations <= core.STRONGEST.iterations);
    }
  }
  const plan = (id.startsWith('standard/') ? standard : scoring)(source, core, 'native');
  const native = buildNative(plan);
  const threads = Math.min(config.workers ?? workerCount(), games / 2);
  const rows = [], wdl = [0, 0, 0], bySide = [wdl.slice(), wdl.slice()];
  let index = start;
  const begin = performance.now();
  await pool(new URL(import.meta.url), threads, { source, plan, native, first, second },
    () => index < start + games / 2 ? { seed: seed + index, prefix: starts[index], index: index++ } : undefined,
    row => {
      rows.push(row);
      for (const [side, { winner }] of row.games.entries()) {
        const outcome = winner === 2 ? 1 : winner === side ? 0 : 2;
        wdl[outcome]++;
        bySide[side][outcome]++;
      }
      if (rows.length % 50 === 0) console.log(rows.length, '/', games / 2, wdl);
    });
  assert.equal(rows.length * 2, games);
  rows.sort((a, b) => a.index - b.index);
  const report = { threads, elapsed: (performance.now() - begin) / 1000, wdl, bySide,
    score: (wdl[0] + .5 * wdl[1]) / games, rows };
  writeFileSync(join(out, 'report.json'), JSON.stringify(report));
} else {
  const { source, plan, native, first, second } = workerData;
  const core = await import(source);
  const { play } = reference(core, { plan, search: nativeSearch(core, native) });
  parentPort.on('message', async ({ prefix, seed, index }) => {
    const games = [];
    for (const side of [0, 1]) games.push(await play(prefix, seed, first, side, second));
    parentPort.postMessage({ index, games });
  });
}
