import * as standard from './corpus.mjs';
import * as local from './scoring.mjs';
import graph from './graph.json' with { type: 'json' };

export const teachers = { standard, 'local-lines': local, 'cross-lines': local.cross, 'line-lead': local.lead };

export function arenaRules(asset) {
  const rule = asset.split('/')[0];
  if (!Object.hasOwn(teachers, rule)) throw Error('未登记对战规则 ' + asset);
  return { preset: graph.rules[rule].preset, configure: teachers[rule].configuration };
}

// 以同一起点的两局作为一次抽样。result 按当前受测棋手的胜、负、和编号 0、1、2。
export function pairedScores(games, createRng) {
  const scores = [], sides = [[0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < games.length; i += 2) {
    const a = games[i], b = games[i + 1];
    if (!b || a.side === b.side) throw Error('对局没有成对交换先后手');
    let score = 0;
    for (const { side, result } of [a, b]) {
      sides[side][[0, 2, 1][result]]++;
      score += [0.5, 0, 0.25][result];
    }
    scores.push(score);
  }
  const [asX, asO] = sides, wdl = asX.map((v, i) => v + asO[i]);
  const pairs = scores.length, seed = 378912, samples = 5000, rng = createRng(seed);
  const boot = Array.from({ length: samples }, () => scores.reduce(s => s + scores[rng.int(pairs)], 0) / pairs);
  boot.sort((a, b) => a - b);
  return { pairs, wdl, asX, asO, score: scores.reduce((a, b) => a + b) / pairs,
    ci95: [boot[125], boot[4874]], samples, seed };
}
