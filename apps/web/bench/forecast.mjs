import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pool, workerCount } from '../../../packages/core/training/reference.mjs';
import { benchmarkLayouts, load, modelSource } from './engine.mjs';

const [out, root] = workerData ?? process.argv.slice(2);
const { id, config } = JSON.parse(readFileSync(resolve(out, 'manifest.json'), 'utf8'));
const { model, limits, split, preset } = config;
const source = model === 'mcts' ? null : modelSource(resolve(root, model));
const entries = source ? [{ verified: [], experimental: [], ...source.entry }] : [];
const api = await load('.', `
  export { modelLoader } from './apps/web/models/loader';
  export { evaluator } from './apps/web/bench/measure.mjs';
  export { calibrateMcts, calibrationFor } from '@uttt/core';
`, { __UTTT_MODELS__: JSON.stringify(entries) }, source ? benchmarkLayouts({ [source.entry.id]: source.layout }) : undefined);
const rule = api.gameRule;
const settings = api.presetSettings(id.startsWith('local-lines/') ? 'scoring-default' : 'standard-default');
if (!preset) Object.assign(settings, api.ANY_OPENING);
const start = rule.create(settings);

function summary({ visits, calibrated, rows }) {
  const predictions = rows.filter(Boolean);
  const n = predictions.length;
  assert(n > 0);
  let loss = 0, correct = 0, draw = 0;
  for (const [, , y, ...p] of predictions) {
    loss -= Math.log(Math.max(p[y], 1e-6));
    correct += +(p.indexOf(Math.max(...p)) === y);
    draw += p[1];
  }
  assert(Number.isFinite(loss));
  const result = { visits, calibrated, n, nll: loss / n, accuracy: correct / n, draw: draw / n };
  console.log(result);
  return { ...result, predictions };
}

if (isMainThread) {
  const max = source ? api.STRONGEST.visits : api.MAX_PLAYOUTS;
  if (!Array.isArray(limits) || !limits.length || limits.some(n => !Number.isInteger(n) || n < 1 || n > max)) {
    throw Error('limits 需要 1 到 ' + max + ' 之间的整数数组');
  }
  const openings = new Set(rule.legal(start, start.grid).map(m => 9 * m.board + m.cell));
  const read = file => readFileSync(resolve(root, config.dataset, file));
  const { seed, stats, digest } = JSON.parse(read('dataset.json'));
  const paths = JSON.parse(read('paths.json')), buffer = read(split + '.i32');
  const table = new Int32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4);
  const tasks = [];
  for (let i = 0; i < table.length; i += 8) {
    const [w, d, l, game, ply, , primary] = table.subarray(i, i + 8);
    if ((!primary && split !== 'cal') || !openings.has(paths[game][0])) continue;
    tasks.push({ index: tasks.length, game, moves: paths[game].slice(0, ply), primary,
      y: [w, d, l].indexOf(1), rng: (seed ^ game ^ Math.imul(ply, 0x9e3779b1)) >>> 0 });
  }
  if (!preset) assert.equal(tasks.length, split === 'cal' ? stats.cal.positions : stats[split].games);
  const threads = Math.min(config.workers ?? (source ? 2 : 8), workerCount(), tasks.length);
  if (!Number.isInteger(threads) || threads < 1) throw Error('没有符合条件的局面或线程数无效');
  const batches = limits.map(visits => ({ visits, calibrated: 0, rows: [] }));
  let next = 0;
  await pool(new URL(import.meta.url), threads, [out, root], () => tasks[next++], ({ index, results }) => {
    results.forEach((result, i) => {
      if (!result) return;
      batches[i].rows[index] = result.row;
      if (result.calibrated) batches[i].calibrated++;
    });
  });
  const report = { digest, threads, backend: source ? source.layout?.kernel ?? 'onnxruntime-web' : 'mcts', order: ['game', 'ply', 'outcome', 'win', 'draw', 'loss'], results: batches.map(summary) };
  writeFileSync(resolve(out, 'report.json'), JSON.stringify(report));
} else {
  const runtime = pathToFileURL(resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs'));
  const loader = source ? api.modelLoader(runtime, name => readFile(resolve(source.dir, name + '.onnx'))) : undefined;
  if (loader) {
    const predict = await loader(source.entry.id, rule, settings);
    if (predict.kernel !== source.layout?.kernel) throw Error('推理内核与评测配置不一致');
  }
  const method = !source && config.calibration && api.calibrationFor({ settings });
  const run = api.evaluator(loader, settings);
  parentPort.on('message', async ({ index, game, moves, primary, y, rng }) => {
    const state = moves.reduce((s, m) => rule.apply(s, start.grid, { board: Math.floor(m / 9), cell: m % 9 }), start);
    const results = [];
    for (const visits of limits) {
      // 校准以一万次为中心。其他预算每局只取主测帧，避免同局多次重复加权。
      if (!primary && visits !== 10_000) { results.push(null); continue; }
      const budget = source ? { playouts: 0, timeLimitMs: 0,
        neural: { model: source.entry.id, mode: visits === 1 ? 'value' : 'puct', visits, exploration: 1.5 } }
        : { playouts: visits, timeLimitMs: 0 };
      const r = await run(state, budget, rng);
      if (!source) assert.equal(r.playouts, visits);
      const corrected = api.calibrateMcts(r, state.ply, method);
      const rates = r.probabilities ?? corrected ?? [r.wins[0], r.draws, r.wins[1]].map(v => v / r.playouts);
      results.push({ row: [game, state.ply, y, ...(state.current ? rates.toReversed() : rates)], calibrated: !!corrected });
    }
    parentPort.postMessage({ index, results });
  });
}
