import assert from 'node:assert/strict';
import { closeSync, createReadStream, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { BLOCK, frameBatches, sharePolicy } from './frames.mjs';
import { canonicalizer, forPlan } from './prepare.mjs';
import { coreModule, reference } from './reference.mjs';

const [root, data, out] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(join(data, name)));
const meta = read('dataset.json'), splits = read('split.json');
const { assertPlan, corpus } = forPlan(meta.plan);
const source = coreModule(), core = await import(source);
assertPlan(meta.plan, source, core, { replay: true });
const { initial, advance } = reference(core, { plan: meta.plan });
const { maps, replay, check, complete } = corpus(core, meta.plan);
const canonical = canonicalizer(maps);
const { positions: n, single } = meta.stats.train;

const games = read('paths.json');
let index = 0;
for await (const line of createInterface({ input: createReadStream(join(root, 'games.jsonl')), crlfDelay: Infinity })) {
  const row = JSON.parse(line);
  check(row, index);
  assert.deepEqual(row.moves, games[index]);
  games[index++] = row;
}
assert.equal(index, games.length);
complete();

const repeats = new Map(), votes = new Uint32Array((n - single) * 81);
const visits = (table, i) => table[i] + table[i + 1] + table[i + 2];
for (const { index: table } of frameBatches(data, 'train', n, { boards: false, table: true })) {
  for (let i = 0; i < table.length; i += 8) {
    const game = table[i + 3], ply = table[i + 4], r = games[game];
    assert(splits[game][0] === 'train' && ply >= r.start && ply < r.moves.length);
    if (visits(table, i) === 1) continue;
    const [key, map] = canonical(r.moves.slice(0, ply).reduce(advance, initial), true);
    repeats.set(key, { offset: 81 * repeats.size, map });
  }
}
assert.equal(repeats.size, n - single);

// 所有续弈票先转回重复局面的原朝向。单票直接在写出时填入，照常合并自对称着法。
for (const r of games) {
  if (splits[r.index][0] !== 'train') continue;
  replay(r, (s, ply) => {
    if (ply < r.start) return;
    const [key, map] = canonical(s, true);
    const found = repeats.get(key);
    if (found) votes[found.offset + found.map.indexOf(map[r.moves[ply]])]++;
  });
}

let choices = 0, varied = 0, symmetric = 0, offset = 0;
const counts = new Uint32Array(BLOCK * 81);
mkdirSync(out, { recursive: true });
const fd = openSync(join(out, 'policy.u32'), 'w');
try {
  for (const { index: table, length, cells } of frameBatches(data, 'train', n, { table: true })) {
    counts.fill(0);
    for (let j = 0; j < length; j++) {
      const row = counts.subarray(j * 81, (j + 1) * 81);
      const i = j * 8, b = j * 200, expected = visits(table, i);
      if (expected === 1) row[games[table[i + 3]].moves[table[i + 4]]] = 1;
      else {
        row.set(votes.subarray(offset, offset + 81));
        offset += 81;
      }
      let total = 0, legal = 0, distinct = 0;
      for (let m = 0; m < 81; m++) {
        total += row[m];
        if (cells[b + m] & 4) legal++;
        else assert.equal(row[m], 0);
        if (row[m]) distinct++;
      }
      assert.equal(total, expected);
      if (legal > 1) choices++;
      if (distinct > 1) varied++;
      if (sharePolicy(maps, cells, b, row)) symmetric++;
    }
    writeFileSync(fd, counts.subarray(0, length * 81));
  }
} finally {
  closeSync(fd);
}
assert.equal(offset, votes.length);
const stats = { digest: meta.digest, n, choices, varied, symmetric, repeats: repeats.size };
writeFileSync(join(out, 'labels.json'), JSON.stringify(stats, null, 2));
console.log(stats);
