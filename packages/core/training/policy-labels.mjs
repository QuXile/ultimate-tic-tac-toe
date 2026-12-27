import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalizer, forPlan } from './prepare.mjs';
import { coreModule, reference } from './reference.mjs';
const [root, data, out] = process.argv.slice(2);
const read = name => readFileSync(join(data, name));
const meta = JSON.parse(read('dataset.json'));
const { assertPlan, corpus } = forPlan(meta.plan);
const splits = JSON.parse(read('split.json'));
const games = readFileSync(join(root, 'games.jsonl'), 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
const paths = JSON.parse(read('paths.json'));
const source = coreModule(), core = await import(source);
assertPlan(meta.plan, source, core, { replay: true });
const { initial, advance } = reference(core, { plan: meta.plan });
const { maps, replay, check, complete } = corpus(core, meta.plan);
const canonical = canonicalizer(maps);
const table = read('train.i32');
const boards = read('train.bin');
const n = meta.stats.train.positions;
const counts = new Uint32Array(n * 81);
const repeats = new Map();
assert.equal(table.length, n * 32);
assert.equal(boards.length, n * 200);
assert.deepEqual(games.map(r => r.moves), paths);
games.forEach(check);
complete();

function at(row, field) {
  return table.readInt32LE((row * 8 + field) * 4);
}
function visits(row) {
  return at(row, 0) + at(row, 1) + at(row, 2);
}

for (let i = 0; i < n; i++) {
  const game = at(i, 3), ply = at(i, 4), r = games[game];
  assert(splits[game][0] === 'train' && ply >= r.start);
  if (visits(i) === 1) counts[81 * i + r.moves[ply]] = 1;
  else {
    const [key, map] = canonical(r.moves.slice(0, ply).reduce(advance, initial), true);
    repeats.set(key, { i, map });
  }
}

// 复用价值头的全部续弈票，先将每次实着旋转回该训练帧的朝向。
for (const r of games) {
  if (splits[r.index][0] !== 'train') continue;
  replay(r, (s, ply) => {
    if (ply < r.start) return;
    const [key, map] = canonical(s, true);
    const found = repeats.get(key);
    if (found) counts[81 * found.i + found.map.indexOf(map[r.moves[ply]])]++;
  });
}

let choices = 0, varied = 0, symmetric = 0;
for (let i = 0; i < n; i++) {
  const row = counts.subarray(i * 81, (i + 1) * 81);
  const b = i * 200;
  let total = 0, legal = 0, distinct = 0;
  for (let j = 0; j < 81; j++) {
    total += row[j];
    if (boards[b + j] & 4) legal++;
    else assert.equal(row[j], 0);
    if (row[j]) distinct++;
  }
  assert.equal(total, visits(i));
  if (legal > 1) choices++;
  if (distinct > 1) varied++;
  // 只有保持本局面、可选格和目标宫不变的对称变换才能共享策略。
  let original;
  symmetry: for (let t = 1; t < maps.length; t++) {
    const map = maps[t];
    for (let j = 0; j < 81; j++) if (boards[b + map[j]] !== boards[b + j]) continue symmetry;
    for (let j = 0; j < 9; j++) if (boards[b + 81 + map[j] % 9] !== boards[b + 81 + j]) continue symmetry;
    if (!original) {
      original = row.slice();
      symmetric++;
    }
    for (let j = 0; j < 81; j++) row[map[j]] += original[j];
  }
}

const stats = { digest: meta.digest, n, choices, varied, symmetric, repeats: repeats.size };
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'policy.u32'), counts);
writeFileSync(join(out, 'labels.json'), JSON.stringify(stats, null, 2));
console.log(stats);
