// 在真实计算线程中跑网页的初评流程。随机种子只由这个对照工具注入。
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { parseArgs } from 'node:util';
import { bundleUrl } from './engine.mjs';
import { searchThread } from './search-thread.mjs';
import { quality } from './review-quality.mjs';
import { positions, reviewGames, saveGame } from './review-games.mjs';

const ms = n => Math.round(n * 100) / 100;
function summary(rows) {
  const times = rows.map(r => r.elapsed).sort((a, b) => a - b);
  const percentile = p => times[Math.ceil(times.length * p) - 1];
  return { samples: rows.length, p50: percentile(.5), p95: percentile(.95),
    maxDispatch: Math.max(...rows.map(r => r.dispatch)), maxCombine: Math.max(...rows.map(r => r.combine)),
    withRates: rows.filter(r => r.hasRates).length,
    complete: rows.filter(r => r.complete).length, unrated: rows.filter(r => r.grade === 'unrated').length,
    proved: rows.filter(r => r.exact).length, units: Math.round(rows.reduce((n, r) => n + r.units, 0) / rows.length) };
}

async function benchmark() {
  const { values: flags } = parseArgs({ options: {
    engine: { type: 'string', default: 'mcts' }, ms: { type: 'string', default: '500' },
    repeat: { type: 'string' }, seed: { type: 'string', default: '391' },
    input: { type: 'string' }, branch: { type: 'string' }, save: { type: 'string' }, step: { type: 'string' },
    size: { type: 'string' }, all: { type: 'boolean' }, reverse: { type: 'boolean' },
    preset: { type: 'string' }, nodes: { type: 'string' }, serial: { type: 'boolean' }, json: { type: 'boolean' },
    quality: { type: 'boolean' }, games: { type: 'string' }, strategy: { type: 'string' },
    tail: { type: 'string', default: '12' }, oracle: { type: 'string', default: '2000000' },
  } });
  const seed = Number(flags.seed), repeat = Number(flags.repeat ?? (flags.quality ? 2 : 3)), limit = Number(flags.ms);
  const step = flags.step === undefined ? undefined : Number(flags.step);
  if (step !== undefined && flags.all) throw Error('请选择 --step 或 --all。');
  if (!flags.quality && (flags.games || flags.tail !== '12' || flags.oracle !== '2000000'))
    throw Error('多局抽样、末段长度和对照求解量只用于 pnpm bench:quality。');
  if (flags.quality && step !== undefined && !flags.input && flags.games === undefined) flags.games = '1';
  if (flags.save && flags.quality) throw Error('导出棋局请用 pnpm bench:review --save 文件.json。');
  if (flags.strategy !== undefined && (!flags.strategy || flags.engine !== 'mcts' || flags.save))
    throw Error('--strategy 仅用于 MCTS 对照，请指定策略标识。');
  const size = Number(flags.size ?? 3);
  if (![3, 4, 5].includes(size)) throw Error('请检查 --size（3、4 或 5）。');
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(repeat) || repeat < 1 ||
      !Number.isInteger(limit) || (limit && (limit < 50 || limit > 60000)) || !['mcts', 'gnn', 'value'].includes(flags.engine))
    throw Error('请检查 --seed、--repeat、--ms（0 表示固定计算量）和 --engine（mcts、gnn 或 value）。');
  const { modelDir, define } = await import('../models/build.ts');
  const url = await bundleUrl('.', `
    export { runSearchWorker, WorkerRatingHost, assessMove, assessMoves, projectAnalysis } from '@uttt/core';
    export { matchConfig, branchMoves, decodeMove, loadArchive, ruleName } from '@uttt/core';
    export { saveUntimedExample } from './apps/web/src/lib/saves/reviewExample';
    export { recommendation, sharesPick } from './apps/web/src/lib/decide/rate';
    export { modelLoader } from './apps/web/models/loader';
    export { modelsFor, models } from './apps/web/models/catalog';
    export { checkedRating, ratingDefaults, ratingOptions, ratingPolicy, ratingIssue } from './apps/web/src/lib/ai/ratingSettings';
  `, define);
  const api = await import(url);
  const { values, ok, errors } = api.checkedRating({
    ...api.ratingDefaults, engine: flags.engine === 'mcts' ? 'mcts' : 'gnn', mode: flags.engine === 'value' ? 'value' : 'puct',
    limit: limit ? 'step' : 'work', stepMs: limit || 500, mcts: flags.strategy ?? api.ratingDefaults.mcts,
    ...(flags.nodes !== undefined && (Number(flags.nodes) === 0 ? { goal: 'off' } : { proofNodes: Number(flags.nodes) })),
  });
  if (!ok) throw Error(JSON.stringify(errors));
  const run = { cpu: cpus()[0]?.model, node: process.version, seed, repeat, reverse: !!flags.reverse,
    build: createHash('sha256').update(url).digest('hex').slice(0, 16) };
  for (const { preset, settings, line } of reviewGames(api, flags, size)) {
    if (flags.save) {
      console.log(JSON.stringify(saveGame(api, settings, seed, step, flags.save)));
      return;
    }
    const replay = (seed, all) => positions(api, settings, seed, all, line, step);
    const dimensions = settings.rows === settings.cols ? settings.rows : settings.cols + '×' + settings.rows;
    const source = { ...run, preset, size: dimensions, calibration: 'auto', ...(line && { settings }) };
    const models = api.modelsFor(settings);
    const issue = api.ratingIssue(values, models);
    if (issue) throw Error(issue);
    const options = api.ratingOptions(values, models);
    // 命令行对照仍默认并行，--serial 固定顺序，避免设备核数改变既有基线。
    options.share = flags.serial && options.proofNodes ? (limit ? .5 : 1) : 0;
    const sha256 = api.models.find(m => m.id === options.method.model)?.sha256;
    let searchSeed;
    const createChannel = () => searchThread(url, modelDir, request => {
      if (request.rating === 'estimate') request.seed = searchSeed;
    });
    const createHost = () => new api.WorkerRatingHost({ ruleId: api.gameRule.meta.id, createChannel }, settings);
    if (flags.quality) {
      const measure = (host, state, value) => {
        searchSeed = value;
        return host.analyze(state, options, limit);
      };
      const checked = await quality({ api, options, createHost, values, replay, measure, flags, repeat, seed });
      const result = { ...source, options, sha256, ...checked };
      console.log(flags.json ? JSON.stringify(result) : result);
      continue;
    }
    const host = createHost();
    const rows = [];
    try {
      const start = performance.now();
      await host.prepare(options);
      const prepare = ms(performance.now() - start);
      const { moves, cases } = replay(seed, flags.all);
      if (flags.reverse) cases.sort((a, b) => b.state.ply - a.state.ply);
      for (let n = 0; n < repeat; n++) for (const { state, count, id } of cases) {
        searchSeed = (seed + n * 1000001 + state.ply) >>> 0;
        const t = performance.now();
        const job = host.analyze(state, options, limit);
        const dispatch = ms(performance.now() - t);
        const raw = await job;
        const startCombine = performance.now();
        const result = api.projectAnalysis(raw, true, api.ratingPolicy(values).distances);
        const { best, ai, grade, critical, brilliant, tempo, loss, exact, reason } = api.assessMove(result, id, api.ratingPolicy(values));
        if (result.choices.length !== count) throw Error('候选数量不符。');
        rows.push({ seed: searchSeed, step: state.ply + 1, id, count, elapsed: ms(performance.now() - t),
          dispatch, combine: ms(performance.now() - startCombine),
          estimate: ms(raw.estimateMs ?? 0), estimateStop: raw.estimateStop, proof: ms(raw.proofMs ?? 0), proofStop: raw.proofStop,
          weak: raw.weakUnits, units: raw.units, nodes: raw.nodes, proved: raw.proved,
          hasRates: raw.choices.every(c => c.rates && c.estimate !== undefined), complete: raw.choices.every(c => c.second !== undefined ||
            flags.engine === 'value' && c.estimate !== undefined), best: best?.id, grade: ai?.grade ?? 'unrated', critical, brilliant, tempo,
          loss: ai?.loss, proofGrade: grade, proofLoss: loss, exact, reason });
      }
      const result = { ...source, options, sha256, prepare, ...summary(rows) };
      if (flags.json) console.log(JSON.stringify({ ...result, moves, rows }));
      else console.log(result);
    } finally { host.dispose(); }
  }
}

try {
  await benchmark();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
