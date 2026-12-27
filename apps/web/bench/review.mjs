import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { load } from './engine.mjs';

const presets = new Map([['standard', 'standard-default'], ['local-lines', 'scoring-default'],
  ['cross-lines', 'scoring-cross-balanced']]);
const [rule, source, ...ids] = process.argv.slice(2);
if (!presets.has(rule) || !source) throw Error('需要规则、棋谱文件和可选的对局编号。');
const manifest = resolve(dirname(source), 'manifest.json');
if (source !== '-' && existsSync(manifest) && !JSON.parse(readFileSync(manifest, 'utf8')).id.startsWith(rule + '/'))
  throw Error('规则与棋谱来源不符。');
const { gameRule: game, createRng, ANY_OPENING, presetSettings, reviewPosition, estimateWinRateMcts, mctsSearch,
  calibrationFor, calibrateMcts } = await load('.', `
  export { reviewPosition } from './packages/core/src/review';
  export { mctsSearch } from './packages/core/src/ai/mcts';
  export { estimateWinRateMcts } from './packages/core/src/winRate';
  export { calibrationFor, calibrateMcts } from './apps/web/src/lib/ai/calibration';
`);
const settings = { ...presetSettings(presets.get(rule)), ...ANY_OPENING };
const initial = game.create(settings), grid = initial.grid;
const calibration = calibrationFor({ settings });
const work = Number(process.env.PLAYOUTS ?? 12288);
const cap = Number(process.env.SOLVE_NODES ?? 8000000);
if (!Number.isSafeInteger(work) || work < 1 || work > 4000000 || !Number.isSafeInteger(cap) || cap < 0 || cap > 2e9)
  throw Error('请检查模拟次数和求解节点数。');

const training = resolve(import.meta.dirname, '../../../packages/core/training');
const node = (...args) => execFileSync(process.execPath, args, { cwd: training });
const binary = cap && rule !== 'cross-lines' && node('native.mjs', 'solve').toString();
const packet = binary && node('selfplay-reference.mjs', 'packet', '0', rule);
function solve(moves, plies, limit) {
  if (!binary || !plies.length) return [];
  const tasks = plies.map(ply => {
    const row = Buffer.alloc(88);
    row.set(moves.slice(0, ply));
    row[81] = ply;
    return row;
  });
  const result = execFileSync(binary, [String(limit)], { input: Buffer.concat([packet, ...tasks]) });
  if (result.length !== tasks.length * 288) throw Error('求解返回不完整。');
  const solved = [];
  for (let i = 0; i < tasks.length; ++i) {
    const row = result.subarray(i * 288, (i + 1) * 288);
    if (!row[281]) continue;
    if (row[282] !== plies[i]) throw Error('求解步数不符。');
    const scores = new Map();
    row.subarray(200, 281).forEach((value, id) => { if (value) scores.set(id, (3 - value) / 2); });
    solved[plies[i]] = scores;
  }
  return solved;
}

// 跨宫暂时没有专用残局求解器。只接收所有合法落点都有终局证明的搜索结果。
function crossProof(s) {
  const values = new Map();
  for (const move of game.legal(s, grid)) {
    const child = game.apply(s, grid, move);
    const outcome = child.settled ?? mctsSearch(game, child, {
      iterations: work, exploration: .56, temperature: 0, rng: createRng(7334),
    }).proof;
    if (!outcome || outcome.kind === 'aborted') return;
    values.set(move.board * 9 + move.cell, outcome.kind === 'draw' ? .5 : +(outcome.winner === s.current));
  }
  return values;
}

function analyse({ index, moves, start = 0, winner }) {
  const states = [initial];
  for (const id of moves) {
    const s = states.at(-1);
    const move = game.legal(s, grid).find(m => m.board * 9 + m.cell === id);
    if (!move) throw Error('无法回放第 ' + states.length + ' 手。');
    states.push(game.apply(s, grid, move));
  }
  const result = states.at(-1).settled;
  if (winner !== undefined && (!result || (result.kind === 'win' ? result.winner : 2) !== winner))
    throw Error('规则与棋谱胜负不符。');
  const indices = moves.map((_, i) => i).slice(rule === 'standard' ? 28 : 42);
  const first = Math.min(cap, 500000);
  const solved = solve(moves, indices, first);
  function review(id, i) {
    const s = states[i], child = states[i + 1];
    const estimate = (position, p, round) => {
      const seed = position.cells.reduce((x, mark) => Math.imul(x ^ mark, 16777619), 19501 + round);
      const stats = estimateWinRateMcts(game, grid, position, {
        rng: createRng(seed), budget: { playouts: work, timeLimitMs: 0 },
      });
      const wdl = calibrateMcts(stats, position.ply, calibration);
      return wdl ? wdl[2 * p] + wdl[1] / 2 : (stats.wins[p] + stats.draws / 2) / stats.playouts;
    };
    if (rule === 'cross-lines' && i >= Math.max(40, start)) solved[i] = crossProof(s);
    const analysis = i < start ? { choices: [] } : reviewPosition(s, estimate, solved[i]);
    return { id, ...analysis, owners: child.owners, scores: child.scores, next: child.nextBoard };
  }
  const steps = moves.map(review);
  if (binary && cap > first) {
    const critical = indices.filter(i => {
      const row = steps[i], actual = row.choices.find(c => c.id === row.id);
      return actual && !row.complete && (actual.loss >= .1 || actual.grade === '待复核' || actual.lines);
    });
    const extra = solve(moves, critical, cap);
    for (const i of critical) if (extra[i]) {
      solved[i] = extra[i];
      steps[i] = review(moves[i], i);
    }
  }
  return { rule, index, start, work, cap: binary ? cap : 0, steps, result };
}

const wanted = new Set(ids.map(Number));
const stream = source === '-' ? process.stdin : createReadStream(source);
for await (const line of createInterface({ input: stream })) {
  const row = JSON.parse(line);
  if (ids.length && !wanted.delete(row.index)) continue;
  console.log(JSON.stringify(analyse(row)));
  if (ids.length && !wanted.size) break;
}
if (wanted.size) throw Error('找不到指定对局 ' + [...wanted].join('、'));
