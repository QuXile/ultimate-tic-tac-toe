import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { build } from 'esbuild';
import { benchmarkLayouts, modelSource } from './engine.mjs';
import { searchDefines } from '@uttt/core/wasm';
import { arenaRules } from '../../../packages/core/training/arena.mjs';
import { pool, workerCount } from '../../../packages/core/training/reference.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

function model(root, key, layouts) {
  if (key === 'mcts' || key === 'minimax') return { id: key };
  const { dir, entry, layout } = modelSource(resolve(root, key));
  layouts[entry.id] = layout;
  if (entry.heads !== 'dual') throw Error('网页对战需要双头模型');
  return { dir, verified: [], experimental: [], ...entry, backend: layout?.kernel ?? 'onnxruntime-web' };
}

function summary(pairs, createRng) {
  const games = pairs.flatMap(p => p.games);
  const counts = side => [0, 2, 1].map(i => games.filter(g => g.result === i && (side == null || g.side === side)).length);
  const scores = pairs.map(p => p.games.reduce((v, g) => v + [0.5, 0, 0.25][g.result], 0));
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const rng = createRng(378912);
  const boot = Array.from({ length: 5000 }, () => mean(scores.map(() => scores[rng.int(scores.length)]))).sort((a, b) => a - b);
  const players = [0, 1].map(i => {
    const turns = games.flatMap(g => g.turns.filter(t => t[0] === i));
    const visits = turns.map(t => t[2]).sort((a, b) => a - b);
    const timed = turns.filter(t => t[3]).map(t => t[2]).sort((a, b) => a - b);
    const count = code => turns.filter(t => t[4] === code).length;
    return { moves: turns.length, reused: turns.filter(t => t[5]).length,
      meanMs: mean(turns.map(t => t[1])), medianVisits: visits[Math.floor(visits.length / 2)],
      timedVisitsMedian: timed[Math.floor(timed.length / 2)] ?? null,
      missWin: count(-2), winsAvailable: count(-2) + count(2), missDefense: count(-1), defenses: count(-1) + count(1) };
  });
  return { pairs: pairs.length, wdl: counts(), asX: counts(0), asO: counts(1), score: mean(scores),
    ci95: [boot[125], boot[4874]], players };
}

if (isMainThread) {
  const [out, root] = process.argv.slice(2);
  const { config, id } = read(resolve(out, 'manifest.json'));
  const { ms = 0, level, start, games, seed } = config;
  const { preset } = arenaRules(id);
  const starts = read(resolve(root, config.openings, 'openings.json'));
  if (!Array.isArray(starts) || (config.workers != null && (!Number.isInteger(config.workers) || config.workers < 1)) || (!level && (!Number.isInteger(ms) || ms < 1)) || !Number.isInteger(games) ||
      !Number.isInteger(start) || start < 0 || games % 2 || games < 2 || start + games / 2 > starts.length)
    throw Error('请提供有效时限或档位、偶数局数和足够的换边起点');
  const layouts = {};
  const models = [config.model, config.opponent].map(key => model(root, key, layouts));
  if (models[0].id === models[1].id && config.model !== config.opponent)
    throw Error('两份不同模型共用了模型标识。请用不同的 identifier 导出，避免误用同一权重。');
  const threads = Math.min(config.workers ?? Math.min(8, workerCount()), games / 2);
  const source = (await build({
    plugins: benchmarkLayouts(layouts),
    stdin: { resolveDir: import.meta.dirname, contents: `
      import { enableSearch } from '../../../packages/core/src/ai/wasm';
      enableSearch();
      export { gameRule, createRng, presetSettings, ANY_OPENING, STRONGEST, AI_LEVELS, levelSettings, searchProfile } from '@uttt/core';
      export { neuralSearch } from '../../../packages/core/src/ai/neural/search';
      export { minimaxSearch } from '../../../packages/core/src/ai/minimax/search';
      export { mctsSearch, MCTS_TUNING_DEFAULTS } from '../../../packages/core/src/ai/mcts';
      export { modelLoader } from '../models/loader';
    ` }, platform: 'node', format: 'esm', bundle: true, write: false,
    define: { ...searchDefines, __UTTT_MODELS__: JSON.stringify(models.filter(m => m.dir)) },
  })).outputFiles[0].contents;
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  const { createRng, AI_LEVELS } = await import(url);
  const presetLevel = AI_LEVELS.find(l => l.label === level);
  if (level && !presetLevel) throw Error('未知档位，可选 ' + AI_LEVELS.map(l => l.label).join('、'));
  const tasks = starts.slice(start, start + games / 2).map((prefix, j) => ({
    index: j + start, seed: seed + start + j, prefix,
  }));
  const started = performance.now(), pairs = [];
  let next = 0;
  await pool(new URL(import.meta.url), threads, { url, models, ms, preset, presetLevel }, () => tasks[next++], pair => {
    pairs.push(pair);
    if (pairs.length % 15 === 0) console.log(pairs.length, '/', tasks.length);
  });
  if (pairs.length !== games / 2) throw Error('对局不完整');
  pairs.sort((x, y) => x.index - y.index);
  const report = { threads, backends: models.map(m => m.backend ?? m.id), elapsed: (performance.now() - started) / 1000, ...summary(pairs, createRng) };
  writeFileSync(resolve(out, 'report.json'), JSON.stringify({ ...report, rows: pairs }));
} else {
  const { url, models, ms, preset, presetLevel } = workerData;
  const api = await import(url);
  const { createRng, gameRule: rule, presetSettings, ANY_OPENING, STRONGEST, modelLoader } = api;
  const settings = { ...presetSettings(preset), ...ANY_OPENING };
  const root = rule.create(settings), { grid } = root;
  const profile = api.searchProfile(root);
  const fixed = api.levelSettings(presetLevel ?? STRONGEST, profile);
  const neural = api.levelSettings(presetLevel ?? STRONGEST, profile, 'dual');
  const runtime = resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs');
  const load = modelLoader(pathToFileURL(runtime), id => readFile(resolve(models.find(m => m.id === id).dir, id + '.onnx')));
  const players = await Promise.all(models.map(async ({ id, dir, backend }, index) => {
    // 与两席独立的网页线程一样，每个棋手保留自己的 Wasm 搜索树。
    const { mctsSearch, minimaxSearch, neuralSearch } = index ? await import(url + '#other') : api;
    if (!dir && id === 'minimax') return (s, rng, timeLimitMs, cache) => {
      let report;
      const move = minimaxSearch(rule, s, s.current, {
        maxDepth: fixed.depth, nodeLimit: presetLevel && fixed.nodeLimit, temperature: fixed.temperature, timeLimitMs, cache,
      }, rng, info => { report = info; });
      return { move, visits: report.nodes, reused: report.reused, timedOut: report.timedOut };
    };
    if (!dir && id === 'mcts') return (s, rng, timeLimitMs, cache) =>
      mctsSearch(rule, s, { ...api.MCTS_TUNING_DEFAULTS, ...fixed, moveOnly: true, rng, timeLimitMs, cache });
    const predict = await load(id, rule, settings);
    if ((predict.kernel ?? 'onnxruntime-web') !== backend) throw Error(id + ' 的推理内核与评测配置不一致');
    return (s, rng, timeLimitMs, cache) =>
      neuralSearch(rule, s, predict, { ...neural, limit: neural.visits, rng, timeLimitMs, cache });
  }));
  for (const play of players) await play(root, createRng(42), 60);
  const id = m => m.board * 9 + m.cell;
  const apply = (s, m) => rule.apply(s, grid, m);
  const won = (s, p) => rule.outcome(s, grid)?.winner === p;
  // 只统计确有机会的漏胜和漏防。通过完整规则独立复盘，不借用任何搜索候选。
  function check(s, legal, pick) {
    const children = legal.map(m => apply(s, m));
    const wins = children.map(child => won(child, s.current));
    if (wins.some(Boolean)) return wins[pick] ? 2 : -2;
    const traps = children.map(child => !rule.outcome(child, grid) &&
      rule.legal(child, grid).some(m => won(apply(child, m), child.current)));
    if (traps.some(Boolean) && traps.includes(false)) return traps[pick] ? -1 : 1;
    return 0;
  }

  parentPort.on('message', async task => {
    const { prefix, seed, index } = task;
    const start = prefix.reduce((s, n) => apply(s, { board: Math.floor(n / 9), cell: n % 9 }), root);
    const games = [];
    for (const side of [index & 1, 1 - (index & 1)]) {
      let s = start, outcome;
      const moves = [], turns = [], cache = {};
      while (!(outcome = rule.outcome(s, grid))) {
        const player = s.current ^ side;
        const rng = createRng(seed ^ Math.imul(moves.length + 1, 0x9e3779b1));
        const legal = rule.legal(s, grid);
        const begin = performance.now();
        const result = await players[player](s, rng, ms, cache);
        const time = performance.now() - begin;
        const code = id(result.move);
        const pick = legal.findIndex(m => id(m) === code);
        if (pick < 0) throw Error('对弈中出现非法落子');
        turns.push([player, +time.toFixed(3), result.iterations ?? result.visits, ms > 0 && (result.timedOut ?? result.elapsed >= ms),
          check(s, legal, pick), result.reused ?? 0]);
        moves.push(code);
        s = apply(s, result.move);
      }
      games.push({ side, result: outcome.kind === 'win' ? outcome.winner ^ side : 2, moves, turns });
    }
    parentPort.postMessage({ ...task, games });
  });
}
