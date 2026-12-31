import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as standard from './corpus.mjs';
import * as scoring from './scoring.mjs';
import { coreModule } from './reference.mjs';

const seed = 12621001;
const limit = 12;
const cap = 32;
export function forPlan(plan) {
  if (plan.rule === 'scoring-uttt') return scoring;
  if (plan.rule === 'scoring-cross-balanced') return scoring.cross;
  if (plan.rule === 'standard-default') return standard;
  throw Error('不支持的训练规则 ' + plan.rule);
}
const splits = ['test', 'cal', 'val', 'train'];
const read = file => JSON.parse(readFileSync(file, 'utf8'));

// 宫间采集前已冻结六手族的分区方式。每组复弈共享六手前缀，留出时只取一局。
function partitionCross(rows) {
  const groups = new Map(), repeats = new Map();
  for (const row of rows) {
    const key = row.openingState;
    if (!groups.has(key)) {
      const bucket = createHash('sha256').update('cross-v1/' + key).digest().readUInt32BE() % 100;
      const split = bucket < 80 ? 'train' : bucket < 88 ? 'val' : bucket < 92 ? 'cal' : 'test';
      groups.set(key, { split, group: row.index });
    }
    const { split, group } = groups.get(key);
    if (row.kind === 'repeat') {
      if (!repeats.has(row.repeatGroup)) repeats.set(row.repeatGroup, key);
      assert.equal(repeats.get(row.repeatGroup), key, '同一复弈组出现不同六手族');
    }
    row.split = split !== 'train' && row.repeatIndex > 0 ? 'reserved' : split;
    row.group = group;
  }
}

// 一个复弈起点可能走出多个六手开局族。按两种关联的传递闭包分配整组。
function partition(rows, rng, points) {
  const parent = rows.map(r => r.index);
  function find(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  const first = new Map();
  function link(key, i) {
    if (!first.has(key)) first.set(key, i);
    else parent[find(i)] = find(first.get(key));
  }
  for (const r of rows) {
    link(r.openingState, r.index);
    if (r.kind === 'repeat') link('r' + r.repeatGroup, r.index);
  }
  const groups = new Map();
  for (const r of rows) {
    r.group = find(r.index);
    if (points || r.kind === 'natural') groups.set(r.group, (groups.get(r.group) ?? 0) + 1);
  }
  // 积分自然局只有少数开局。各层一起留出，热门开局只训练，每组复弈只评一次。
  if (points) {
    const assignment = new Map();
    for (const [id, count] of groups) {
      const p = count > 150 ? 1 : rng.next();
      assignment.set(id, p < .06 ? 'test' : p < .10 ? 'cal' : p < .16 ? 'val' : 'train');
    }
    for (const row of rows) {
      const name = assignment.get(row.group);
      row.split = name !== 'train' && row.repeatIndex > 0 ? 'reserved' : name;
    }
    return;
  }
  const sorted = [...groups].map(([group, n]) => ({ group, n, tie: rng.next() }))
    .sort((a, b) => b.n - a.n || a.tie - b.tie);
  // 巨大连通组整体留在训练侧，不让一次开局选择主导校准或盲测。
  const total = sorted.reduce((s, g) => s + g.n, 0);
  let rest = total;
  while (sorted.length > 4 && sorted[0].n > rest / 10) rest -= sorted.shift().n;
  const hold = Math.min(.75, .40 * total / rest);
  const target = { train: 1 - hold, test: hold * 3 / 8, val: hold * 3 / 8, cal: hold / 4 };
  const names = Object.keys(target);
  const allocated = Object.fromEntries(names.map(k => [k, 0]));
  const assignment = new Map();
  const average = rest / sorted.length;
  let mass = 0;
  for (const { group, n } of sorted) {
    // 同时平衡自然局数和独立组数，避免一个热门开局独占某个留出集。
    const weight = n + average;
    mass += weight;
    const deficit = name => target[name] * mass - allocated[name];
    const split = names.reduce((a, b) => deficit(b) > deficit(a) ? b : a);
    assignment.set(group, split);
    allocated[split] += weight;
  }
  for (const r of rows) {
    const split = assignment.get(r.group) ?? 'train';
    r.split = split === 'train' || r.kind === 'natural' ? split : 'reserved';
  }
  for (const name of names) assert(rows.some(r => r.split === name), '自然开局组不足，无法划分 ' + name);
}

export function canonicalizer(maps) {
  const inverse = maps.map(map => {
    const order = new Uint8Array(90);
    for (let i = 0; i < 81; i++) order[map[i]] = i;
    for (let i = 0; i < 9; i++) order[81 + map[i] % 9] = 81 + i;
    return order;
  });
  const marks = new Uint8Array(90);
  const key = Buffer.alloc(24);
  return (s, oriented = false) => {
    marks.set(s.cells);
    for (let i = 0; i < 9; i++) marks[81 + i] = s.owners?.[i] ?? 2;
    let best = 0;
    let target = s.nextBoard ?? 9;
    for (let j = 1; j < inverse.length; j++) {
      const a = inverse[j], b = inverse[best];
      let i = 0;
      while (i < 90 && marks[a[i]] === marks[b[i]]) i++;
      const to = s.nextBoard === null ? 9 : maps[j][s.nextBoard] % 9;
      if (i < 90 ? marks[a[i]] < marks[b[i]] : to < target) {
        best = j;
        target = to;
      }
    }
    // 每格或宫仅有三种状态，2 位无损保存。先确定朝向，每个局面只分配一个键。
    const order = inverse[best];
    for (let i = 0; i < 88; i += 4) {
      key[i >> 2] = marks[order[i]] | marks[order[i + 1]] << 2 | marks[order[i + 2]] << 4 | marks[order[i + 3]] << 6;
    }
    key[22] = marks[order[88]] | marks[order[89]] << 2;
    key[23] = target * 2 + s.current;
    const value = key.toString('latin1');
    return oriented ? [value, maps[best]] : value;
  };
}

// 90 个格和宫各用一个字节保存 8–12 列。全局节点保留原始浮点值。
function writer(dir, name, size) {
  const file = join(dir, name + '.bin');
  const buffer = Buffer.alloc(200 * 1024);
  const table = new Int32Array(size * 8);
  let count = 0;
  function flush(bytes) {
    writeFileSync(file, buffer.subarray(0, bytes), { flag: count <= 1024 ? 'w' : 'a' });
  }
  return {
    add(nodes, votes, r, ply, free, primary) {
      const offset = (count % 1024) * 200;
      for (let i = 0; i < 90; i++) {
        const a = i * 40 + 8;
        buffer[offset + i] = nodes[a] | nodes[a + 1] << 1 | nodes[a + 2] << 2 | nodes[a + 3] << 3 | nodes[a + 4] << 4;
      }
      buffer.set(new Uint8Array(nodes.buffer, nodes.byteOffset + (nodes.length - 27) * 4, 108), offset + 92);
      table.set([...votes, r.index, ply, +free, +primary, r.group], count * 8);
      if (++count % 1024 === 0) flush(buffer.length);
    },
    close(votes) {
      if (count % 1024) flush(count % 1024 * 200);
      const data = table.subarray(0, count * 8);
      const wdl = [0, 0, 0];
      let single = 0, capped = 0, max = 0;
      for (let i = 0; i < data.length; i += 8) {
        if (votes) {
          const slot = 3 * data[i];
          data.set(votes.subarray(slot, slot + 3), i);
        }
        const n = data[i] + data[i + 1] + data[i + 2];
        if (n === 1) single++;
        if (n > cap) capped++;
        max = Math.max(max, n);
        for (let j = 0; j < 3; j++) wdl[j] += data[i + j];
      }
      writeFileSync(join(dir, name + '.i32'), data);
      return { positions: count, wdl, single, capped, max };
    },
  };
}

function picks(available, train, rng) {
  const result = train ? [available.shift()] : [];
  const n = Math.min(available.length, limit - result.length);
  for (let j = 0; j < n; j++) {
    const a = Math.floor(j * available.length / n);
    const b = Math.floor((j + 1) * available.length / n);
    result.push(available[a + rng.int(b - a)]);
  }
  return result;
}

export function openingSets(dir) {
  return globSync('**/openings.json', { cwd: dir }).sort().map(file => {
    const data = read(join(dir, file));
    return (data.rows ?? data).map(row => row.prefix ?? row);
  });
}

export function protectGames(dir, protect) {
  if (existsSync(join(dir, 'starts.json'))) {
    for (const row of read(join(dir, 'starts.json'))) protect(row.moves, true);
  } else if (existsSync(join(dir, 'test.json'))) {
    for (const split of ['select', 'test']) {
      const file = join(dir, split + '.json');
      if (existsSync(file)) for (const row of read(file)) protect(row.moves, false);
    }
  } else if (existsSync(join(dir, 'games.jsonl'))) {
    const games = readFileSync(join(dir, 'games.jsonl'), 'utf8').trim();
    for (const line of games.split(/\r?\n/)) {
      const row = JSON.parse(line);
      protect([...(row.prefix ?? []), ...row.moves], true);
    }
  } else {
    const sets = openingSets(dir);
    assert(sets.length, '找不到需要隔离的棋谱或起点 ' + dir);
    for (const rows of sets) for (const moves of rows) protect(moves, false);
  }
}

export async function prepare(input, output, dense = false, reuse, exclude = []) {
  const games = join(input, 'games.jsonl');
  if (!existsSync(games)) throw Error('尚未找到已校验的 games.jsonl，请等待采集完成。');
  if (existsSync(join(output, 'dataset.json'))) throw Error('数据集已存在，请另选输出目录。');
  const source = coreModule(), core = await import(source);
  const plan = read(join(input, 'collection.json'));
  const { assertPlan, corpus } = forPlan(plan);
  const cross = plan.rule === 'scoring-cross-balanced';
  const points = plan.rule === 'scoring-uttt';
  assertPlan(plan, source, core, { replay: true });
  const { grid, initial, maps, check, complete, replay } = corpus(core, plan);
  const rule = core.gameRule, encode = core.graphEncoder(initial);
  const { nodes, edges } = encode(initial, rule.legal(initial, grid));
  assert.equal(nodes.length, (cross ? 315 : points ? 163 : 171) * 40);
  assert.equal(edges.length, (cross ? 1686 : points ? 774 : 822) * 3);
  const text = readFileSync(games, 'utf8');
  const rows = text.trim().split(/\r?\n/).map(line => JSON.parse(line));
  rows.forEach(check);
  complete();
  for (const row of rows) row.openingState ??= standard.openingKey(maps, row.moves);
  if (reuse) {
    const split = read(join(reuse, 'split.json'));
    assert.deepEqual(read(join(reuse, 'paths.json')), rows.map(r => r.moves), '划分与棋谱不匹配');
    rows.forEach((r, i) => { [r.split, r.group] = split[i]; });
  } else if (cross) partitionCross(rows);
  else partition(rows, core.createRng(seed), points);
  const canonical = canonicalizer(maps);
  const external = new Set(), families = new Set();
  for (const dir of exclude) protectGames(dir, (moves, full) => {
    assert(Array.isArray(moves) && moves.length >= 6, '只用至少六手的开局隔离训练数据，首步诊断不能作为独立评测集。');
    families.add(standard.openingKey(maps, moves));
    let state = initial;
    for (const [ply, move] of moves.entries()) {
      if (full && ply >= 6) external.add(canonical(state));
      state = rule.apply(state, grid, { board: Math.floor(move / 9), cell: move % 9 });
    }
    if (!full || cross) external.add(canonical(state));
  });
  let removed = 0;
  if (families.size) for (const row of rows) {
    if ((cross || row.split === 'train') && families.has(row.openingState)) {
      row.split = 'reserved';
      removed++;
    }
  }
  const reserved = rows.filter(r => r.split === 'reserved');
  for (const row of reserved) replay(row);

  mkdirSync(output, { recursive: true });
  const put = (name, value) => writeFileSync(join(output, name), value);
  put('template.f32', nodes);
  put('edges.i32', edges);
  put('d4.json', JSON.stringify(maps));
  put('paths.json', JSON.stringify(rows.map(r => r.moves)));
  const scratch = new Float32Array(nodes.length);
  const held = new Map(), stats = {};
  if (cross) for (const key of external) held.set(key, 'external');
  for (const name of splits) {
    const train = name === 'train';
    if (train && !cross) for (const key of external) held.set(key, 'external');
    const items = rows.filter(r => r.split === name);
    const total = items.reduce((s, r) => s + r.engines.length, 0);
    const out = writer(output, name, train && dense ? total : items.length * limit);
    const slots = new Map();
    const votes = train ? new Int32Array(total * 3) : null;
    const saved = train ? new Uint8Array(total) : null;
    let collisions = 0, selected = 0, missingStart = 0;
    for (const r of items) {
      const rng = core.createRng(r.seed ^ seed);
      const positions = [];
      replay(r, (state, ply) => {
        if (ply < (train ? r.start : Math.max(r.start, 7))) return;
        const key = canonical(state);
        const y = r.winner === 2 ? 1 : r.winner === state.current ? 0 : 2;
        if (held.has(key) && held.get(key) !== name) collisions++;
        else if (train) {
          // 对所有到达本局面的续弈先计票，抽帧只决定是否保留这个局面。
          if (!slots.has(key)) slots.set(key, slots.size);
          const slot = slots.get(key);
          votes[slot * 3 + y]++;
          positions.push({ ply, state, slot });
        } else {
          held.set(key, name);
          positions.push({ ply, state, y });
        }
      });
      if (train && positions[0]?.ply !== r.start) missingStart++;
      if (!positions.length && train) continue;
      if (!positions.length && cross) {
        // 指定残局有时只有一手可采，若与优先留出的局面重合则保留整局，不挪用前缀。
        r.split = 'reserved';
        reserved.push(r);
        continue;
      }
      assert(positions.length, '留出对局没有可用位置 ' + r.index);
      const chosen = train && dense ? positions : picks(positions, train, rng);
      const primary = train ? -1 : rng.int(chosen.length);
      selected += chosen.length;
      for (const [j, { ply, state, slot, y }] of chosen.entries()) {
        if (train && saved[slot]) continue;
        if (train) saved[slot] = 1;
        const values = train ? [slot, 0, 0] : [+(y === 0), +(y === 1), +(y === 2)];
        const graph = encode(state, rule.legal(state, grid), scratch);
        out.add(graph.nodes, values, r, ply, state.nextBoard === null, j === primary);
      }
    }
    const byKind = {}, natural = new Map();
    const counted = cross && !train ? items.filter(r => r.split === name) : items;
    for (const r of counted) {
      byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
      if (r.kind === 'natural') natural.set(r.group, (natural.get(r.group) ?? 0) + 1);
    }
    stats[name] = { games: counted.length, byKind, groups: new Set(counted.map(r => r.group)).size,
      families: new Set(counted.map(r => r.openingState)).size, naturalGroups: natural.size,
      largestNaturalGroup: Math.max(0, ...natural.values()), collisions, missingStart, selected, ...out.close(votes) };
    stats[name].largestNaturalShare = stats[name].largestNaturalGroup / (byKind.natural || 1);
    console.log(name, stats[name]);
  }
  put('split.json', JSON.stringify(rows.map(r => [r.split, r.group])));
  const meta = { version: 1, plan, seed, limit, cap, reserved: reserved.length, stats };
  if (exclude.length) meta.protected = { positions: external.size, families: families.size, removed };
  if (dense) meta.trainingFrames = 'all';
  const hash = createHash('sha256').update(JSON.stringify(meta));
  const files = ['template.f32', 'edges.i32', 'd4.json', 'paths.json', 'split.json',
    ...splits.flatMap(k => [k + '.bin', k + '.i32'])];
  for (const file of files) {
    for await (const chunk of createReadStream(join(output, file))) hash.update(chunk);
  }
  const report = { ...meta, digest: hash.digest('hex') };
  put('dataset.json', JSON.stringify(report, null, 2));
  return report;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const [input, output, arg, reuse, ...exclude] = process.argv.slice(2);
  await prepare(input, output, arg === 'dense', reuse, exclude);
}
