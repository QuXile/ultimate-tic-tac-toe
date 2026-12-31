// 从项目根目录运行。首步不参与搜索，每个对称组固定一着，再与网页用同一评估入口。
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { bundleUrl } from './engine.mjs';
import { define, modelDir } from '../models/build.ts';

const catalog = JSON.parse(define.__UTTT_MODELS__);
const url = isMainThread ? await bundleUrl('.', `
  export { evaluatePosition, availableModels, resolveModel, resolveStrategy, modelExploration, aiRuleId } from '@uttt/core';
  export { modelLoader } from './apps/web/models/loader';
`, define) : workerData.url;
const api = await import(url);
const { gameRule: rule } = api;
const { PRESET, MODEL, STRATEGY, CELLS, SEED = '37201', GAMES = '0', VISITS = '512',
  ITERATIONS = '65536', UTTT_WORKERS = Math.min(8, availableParallelism()) } = process.env;
const games = +GAMES;
if (![+SEED, +VISITS, +ITERATIONS, +UTTT_WORKERS].every(v => Number.isSafeInteger(v) && v > 0)
    || !Number.isSafeInteger(games) || games < 0 || games % 2) throw Error('用量应为正整数，换边局数应为非负偶数');

function tasks() {
  const rows = [];
  const presets = PRESET?.split(',') ?? api.BUILTIN_PRESETS.map(p => api.aiRuleId(p.id));
  for (const id of new Set(presets)) {
    const settings = { ...api.presetSettings(id), ...api.ANY_OPENING };
    const start = rule.create(settings), { grid } = start;
    const list = api.availableModels(settings, catalog);
    const net = !STRATEGY && api.resolveModel(list, MODEL, 'heatmap');
    if (MODEL && !net) throw Error('模型不适用于 ' + id);
    const strategy = api.resolveStrategy(list.profile, 'mcts', STRATEGY, 'heatmap');
    if (!strategy) throw Error('策略不适用于 ' + id);
    const legal = rule.legal(start, grid);
    const symmetric = !net || catalog.find(m => m.id === net.id)?.symmetric;
    const groups = symmetric && rule.symmetryGroups?.(start, grid, legal) || legal.map(m => [m]);
    for (const group of groups) {
      const move = group[0], code = (move.board + 1) + '.' + (move.cell + 1);
      if (CELLS && !CELLS.split(',').includes(code)) continue;
      const neural = net ? { model: net.id, visits: +VISITS, exploration: api.modelExploration(net.heads) } : undefined;
      rows.push({ id, settings, move, code, count: group.length, neural, strategy: strategy.id });
    }
  }
  if (!rows.length) throw Error('没有符合条件的代表落点');
  return rows;
}

if (isMainThread) {
  const rows = tasks(), results = [];
  const work = rows.entries();
  await Promise.all(Array.from({ length: Math.min(rows.length, +UTTT_WORKERS) }, () =>
    new Promise((done, fail) => {
      const thread = new Worker(new URL(import.meta.url), { workerData: { url } });
      thread.on('error', fail);
      thread.on('exit', status => status ? fail(Error('评估线程异常退出')) : done());
      function next() {
        const job = work.next();
        thread.postMessage(job.value ?? null);
      }
      thread.on('message', ([i, record]) => { results[i] = record; next(); });
      next();
    })));
  console.log(JSON.stringify({ seed: +SEED, games, visits: +VISITS, iterations: +ITERATIONS, results }));
} else {
  const load = api.modelLoader(new URL('../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url),
    id => readFile(resolve(modelDir, id + '.onnx')));
  parentPort.on('message', async job => {
    if (!job) return parentPort.close();
    const [i, { id, settings, move, code, count, neural, strategy }] = job;
    const initial = rule.create(settings), state = rule.apply(initial, initial.grid, move);
    const rngSeed = +SEED + move.board * initial.grid.cells + move.cell;
    const run = mode => api.evaluatePosition(rule, { settings, state, rngSeed, budget: {
      playouts: games || +ITERATIONS, timeLimitMs: 0, strategy, movePlayouts: games ? +ITERATIONS : undefined,
      neural: neural && { ...neural, mode },
    } }, load);
    const result = await run(games ? 'verify' : 'puct');
    const value = neural && !games ? (await run('value')).probabilities : undefined;
    const wdl = result.probabilities ?? [result.wins[0], result.draws, result.wins[1]];
    parentPort.postMessage([i, { id, code, count, engine: neural?.model ?? strategy, value, wdl }]);
  });
}
