// 用实际的网页分析线程逐着评估。这里只接收留出集行号，求解标签留在 Python 端。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { arenaRules } from '../../../packages/core/training/arena.mjs';
import { workerCount } from '../../../packages/core/training/reference.mjs';
import { benchmarkLayouts, bundleUrl, modelSource } from './engine.mjs';
import { searchThread } from './search-thread.mjs';

const [out, root] = process.argv.slice(2);
const read = (dir, name) => JSON.parse(readFileSync(resolve(dir, name + '.json'), 'utf8'));
const { config } = read(out, 'manifest');
const { preset } = arenaRules(config.dataset);
const { indices, digest } = read(out, 'review-input');
const dataset = resolve(root, config.dataset);
const meta = read(dataset, 'dataset');
assert.equal(digest, meta.digest);
const paths = read(dataset, 'paths');
const bytes = readFileSync(resolve(dataset, config.split + '.i32'));
const table = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
const tasks = indices.map(i => {
  const [, , , game, ply] = table.subarray(i * 8, i * 8 + 8);
  assert(game >= 0 && ply >= 0 && ply < paths[game].length);
  return { moves: paths[game].slice(0, ply), seed: (meta.seed ^ game ^ Math.imul(ply, 0x9e3779b1)) >>> 0 };
});
const threads = Math.min(config.workers, workerCount(), tasks.length);
const models = {};

async function compare(key) {
  const { entry, dir, layout } = modelSource(resolve(root, key));
  const url = await bundleUrl('.', `
    export { runSearchWorker, WorkerRatingHost, assessMoves, byEstimate } from '@uttt/core';
    export { modelLoader } from './apps/web/models/loader';
    export { modelsFor } from './apps/web/models/catalog';
    export { checkedRating, ratingDefaults, ratingOptions, ratingPolicy, ratingIssue } from './apps/web/src/lib/ai/ratingSettings';
  `, { __UTTT_MODELS__: JSON.stringify([{ verified: [], experimental: [], ...entry }]) },
  benchmarkLayouts({ [entry.id]: layout }));
  const api = await import(url);
  const rule = api.gameRule;
  const settings = { ...api.presetSettings(preset), ...api.ANY_OPENING };
  const start = rule.create(settings);
  const catalog = api.modelsFor(settings);
  const limits = config.webVisits.map(visits => {
    const { values, ok, errors } = api.checkedRating({
      ...api.ratingDefaults, engine: 'gnn', gnn: entry.id, mode: visits ? 'puct' : 'value',
      visits: visits || api.ratingDefaults.visits, limit: 'work', goal: 'off',
    });
    if (!ok) throw Error(JSON.stringify(errors));
    const issue = api.ratingIssue(values, catalog);
    if (issue) throw Error(issue);
    const options = api.ratingOptions(values, catalog);
    assert.equal(options.method.model, entry.id);
    assert.equal(options.method.visits, visits);
    assert.equal(options.proofNodes, 0);
    return { visits, options, policy: api.ratingPolicy(values), rows: [] };
  });
  let next = 0;
  async function worker() {
    let seed;
    const createChannel = () => searchThread(url, dir, request => {
      if (request.rating === 'estimate') request.seed = seed;
    }, undefined, layout?.kernel ?? null);
    const host = new api.WorkerRatingHost({ ruleId: rule.meta.id, createChannel }, settings);
    try {
      while (next < tasks.length) {
        const i = next++, task = tasks[i];
        seed = task.seed;
        const state = task.moves.reduce((s, m) => rule.apply(s, start.grid, { board: Math.floor(m / 9), cell: m % 9 }), start);
        for (const { options, policy, rows } of limits) {
          const result = await host.analyze(state, options, 0);
          const choices = api.assessMoves(result, policy).sort(api.byEstimate);
          if (!choices.length || choices.some(c => !Number.isFinite(c.actual.estimate))) throw Error('候选未完成同一轮估算');
          rows[i] = choices.map(c => c.actual.id);
        }
      }
    } finally { host.dispose(); }
  }
  await Promise.all(Array.from({ length: threads }, worker));
  const backend = layout?.kernel ?? 'onnxruntime-web';
  console.log(key, backend, tasks.length, '个局面，每落点访问量', config.webVisits);
  return { backend, order: Object.fromEntries(limits.map(({ visits, rows }) => [visits, rows])) };
}

for (const key of [config.model, ...(config.compare ?? [])]) models[key] = await compare(key);
writeFileSync(resolve(out, 'review-orders.json'), JSON.stringify({ digest, indices, threads, models }));
