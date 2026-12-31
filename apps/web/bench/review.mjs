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
const { gameRule: game, ANY_OPENING, presetSettings, assessMove, projectAnalysis, combineRatings, ratingIds, estimateMoves, immediateProof, prove, GRADE_NAMES } = await load('.', `
  export { assessMove, projectAnalysis, combineRatings, GRADE_NAMES } from './packages/core/src/review';
  export { ratingIds, estimateMoves, immediateProof, prove } from './packages/core/src/ai/review';
`);
const settings = { ...presetSettings(presets.get(rule)), ...ANY_OPENING };
const initial = game.create(settings), grid = initial.grid;
const iterations = Number(process.env.PLAYOUTS ?? 32768);
const nodes = Number(process.env.SOLVE_NODES ?? 2_000_000);
const goal = process.env.SOLVE_GOAL ?? 'steps';
if (!['steps', 'outcome', 'full'].includes(goal)) throw Error('SOLVE_GOAL 应为 steps、full 或 outcome。');
const distances = goal !== 'outcome';
if (!Number.isSafeInteger(iterations) || iterations < 256 || iterations > 8_000_000 ||
    !Number.isSafeInteger(nodes) || nodes < 0 || nodes > 256_000_000) throw Error('请检查搜索量。');
const method = { engine: 'mcts', strategy: 'auto', iterations, weakIterations: Math.min(512, Math.floor(iterations / 4)) };
const policy = { reversal: .10, tolerance: .06 };

async function analyse({ index, moves, start = 0, winner }) {
  let s = initial;
  const steps = [];
  for (const [i, id] of moves.entries()) {
    const move = game.legal(s, grid).find(m => m.board * grid.cells + m.cell === id);
    if (!move) throw Error('无法回放第 ' + (i + 1) + ' 手。');
    const child = game.apply(s, grid, move);
    const step = { id, owners: child.owners, scores: child.scores, next: child.nextBoard };
    if (i >= start) {
      const t = performance.now();
      const bounds = nodes ? prove(s, nodes, 0, goal) : immediateProof(s);
      const estimates = await estimateMoves(s, settings, method, 0, (index ?? 0) * 81 + i + 1);
      const analysis = projectAnalysis(combineRatings(ratingIds(s), bounds, estimates, performance.now() - t), true, distances);
      const { best, ai, grade, critical, brilliant, tempo, loss, exact, reason } = assessMove(analysis, id, policy);
      Object.assign(step, analysis, { best: best?.id, ai, proofGrade: GRADE_NAMES[grade], critical, brilliant, tempo, proofLoss: loss, exact, reason });
    }
    steps.push(step);
    s = child;
  }
  const result = s.settled;
  if (winner !== undefined && (!result || (result.kind === 'win' ? result.winner : 2) !== winner))
    throw Error('规则与棋谱胜负不符。');
  return { rule, index, start, method, nodes, goal, steps, result };
}

const wanted = new Set(ids.map(Number));
const stream = source === '-' ? process.stdin : createReadStream(source);
for await (const line of createInterface({ input: stream })) {
  const row = JSON.parse(line);
  if (ids.length && !wanted.delete(row.index)) continue;
  console.log(JSON.stringify(await analyse(row)));
  if (ids.length && !wanted.size) break;
}
if (wanted.size) throw Error('找不到指定对局 ' + [...wanted].join('、'));
