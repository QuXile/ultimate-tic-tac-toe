import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { advance, load } from './engine.mjs';

const { GAMES = '20', AI = 'minimax', OPPONENT, ITERATIONS = '2000', DEPTH = '6', MS = '1000',
  LEVEL, OPPONENT_LEVEL = LEVEL, MODEL, OPPONENT_MODEL, NODES = '0', VISITS = '128',
  STRATEGY, OPPONENT_STRATEGY, SIZE, PRESET, BUDGET, START = '3,6,9,12,15,18,21,24', SEED = '24520' } = process.env;
const openings = START.split(',').map(Number);
const opponentId = OPPONENT ?? (process.argv[2] ? AI : 'mcts');
const manual = { budget: BUDGET ?? (+MS ? 'both' : 'work'), iterations: +ITERATIONS, depth: +DEPTH, nodeLimit: +NODES,
  visits: +VISITS, timeLimitMs: +MS };

// 各执一方的 Wasm 实例独立，避免两棵树互相覆盖。
async function engine(path = '.', id, side) {
  const source = `export * as core from '@uttt/core'; export const side = ${side};`;
  if (id === 'dual') return { ...await load(path, source), partner: await load(path, source + 'export const extra = true;') };
  if (id !== 'gnn') return load(path, source);
  const web = resolve(path, 'apps/web');
  const { define, modelDir } = await import(pathToFileURL(resolve(web, 'models/build.ts')));
  const api = await load(path, source + "export { modelLoader } from './apps/web/models/loader';", define);
  const runtime = pathToFileURL(resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs'));
  return { ...api, models: JSON.parse(define.__UTTT_MODELS__),
    predict: api.modelLoader(runtime, name => readFile(resolve(modelDir, name + '.onnx'))) };
}

async function player(api, rule, config, id, level, model, strategy) {
  const { core } = api;
  const factory = rule.ais.find(a => a.id === id);
  if (!factory) throw Error('找不到 AI ' + id);
  const grade = level && core.levelSettings && core.AI_LEVELS.find((l, i) => l.label === level || i + 1 === +level);
  if (level && !grade) throw Error('找不到思考预设 ' + level);
  let heads, predict;
  if (id === 'gnn') {
    const list = core.availableModels(config, api.models);
    const pick = core.resolveModel(list, model);
    if (!pick && !PRESET) return;
    if (!pick) throw Error(core.modelIssue(model, list) + '，请检查 PRESET 与模型');
    ({ id: model, heads } = pick);
    predict = await api.predict(model, rule, config);
  }
  const profile = core.searchProfile(rule.create(config));
  const defaults = grade || (predict && core.AI_LEVELS[1]);
  const settings = defaults ? core.levelSettings(defaults, profile, heads) : {};
  for (const { kind, key } of core.resourcesFor(id)) {
    if (kind === 'gnn') continue;
    const value = (key === 'minimaxStrategy' ? strategy?.split('/')[1] : strategy?.split('/')[0]) ?? 'auto';
    const issue = core.strategyIssue(profile, kind, value);
    if (issue && !PRESET && value === 'auto') {
      console.log(core.ruleName(config), '跳过', id, issue);
      return;
    }
    if (issue) throw Error(issue);
    settings[key] = core.resolveStrategy(profile, kind, value).id;
  }
  if (!grade) Object.assign(settings, manual);
  if (predict) settings.model = model;
  const partner = api.partner?.gameRule;
  function create(rng, cache) {
    const run = partner && (({ aiId, settings, state, player }) => {
      const engine = aiId === 'mcts' ? rule : partner;
      return engine.ais.find(a => a.id === aiId).create(settings, { cache }, rng).selectMove(state, player);
    });
    return factory.create(settings, { cache, run, loadModel: async () => predict }, rng);
  }
  return { name: [predict ? model : id, settings.strategy, settings.minimaxStrategy, grade?.label].filter(Boolean).join('/'), create };
}

const current = await engine('.', AI, 0);
const opponent = await engine(process.argv[2], opponentId, 1);
let matches = 0;
const rule = current.gameRule, rival = opponent.gameRule;
for (const preset of current.BUILTIN_PRESETS) {
  if (PRESET && PRESET !== preset.id) continue;
  const config = current.presetSettings(preset);
  if (SIZE && +SIZE !== config.cols) Object.assign(config, current.ANY_OPENING, { cols: +SIZE, rows: +SIZE });
  const grid = rule.grid(config);
  const rivalGrid = rival.grid(config);
  const results = [0, 0, 0];
  const elapsed = [0, 0];
  const moves = [0, 0];
  const players = [
    await player(current, rule, config, AI, LEVEL, MODEL, STRATEGY),
    await player(opponent, rival, config, opponentId, OPPONENT_LEVEL, OPPONENT_MODEL ?? (process.argv[2] ? MODEL : undefined), OPPONENT_STRATEGY),
  ];
  if (players.includes(undefined)) continue;
  matches++;
  for (let i = 0; i < +GAMES; i++) {
    const cache = [{}, {}];
    const pair = Math.floor(i / 2);
    const seed = (+SEED + pair * 104729) >>> 0;
    // 每手单独取种子，避免被迫走法的提前返回改变后续随机序列。
    const turns = current.createRng(seed ^ 0x9e3779b9);
    const opening = openings[pair % openings.length];
    let other = rival.create(config);
    let state = advance(current, rule, config, opening, seed, move => { other = rival.apply(other, rivalGrid, move); });
    if (rule.outcome(state, grid)) {
      state = rule.create(config);
      other = rival.create(config);
    }
    while (!rule.outcome(state, grid)) {
      const side = i % 2 ^ state.current;
      const ai = players[side].create(current.createRng(turns.int(2 ** 32)), cache[side]);
      const start = performance.now();
      const move = await ai.selectMove(side ? other : state, state.current);
      elapsed[side] += performance.now() - start;
      moves[side]++;
      state = rule.apply(state, grid, move);
      other = rival.apply(other, rivalGrid, move);
    }
    const result = rule.outcome(state, grid);
    const check = rival.outcome(other, rivalGrid);
    if (result.kind !== check?.kind || result.winner !== check.winner) throw new Error('两个版本的终局判定不一致');
    results[result.kind === 'win' ? i % 2 ^ result.winner : 2]++;
  }
  const score = ((results[0] + results[2] * 0.5) * 100 / +GAMES).toFixed(1);
  console.log(preset.name, grid.cols + '×' + grid.rows, players[0].name, 'vs', players[1].name,
    '胜/负/和', results.join('/'), '得分率', score + '%',
    '每步毫秒', elapsed.map((t, i) => (t / moves[i]).toFixed(2)).join(' / '));
}
if (!matches) throw Error('没有双方都能使用的规则，请检查 PRESET、策略与模型设置。');
