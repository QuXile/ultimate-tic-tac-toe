import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLOCK, frameBatches, packFrame, sharePolicy } from './frames.mjs';
import { canonicalizer, protectGames } from './prepare.mjs';
import { coreModule, presetMoves, reference } from './reference.mjs';
import { arenaRules } from './arena.mjs';
import { checkSampling, openingOf } from './sampling.mjs';
import imported from './imported-sampling.json' with { type: 'json' };
import graph from './graph.json' with { type: 'json' };
const [out, root] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const { id: key, task, config: cfg } = read(join(out, 'manifest.json'));
const { preset } = arenaRules(key);
const focused = preset !== graph.rules.standard.preset;
const dataset = join(root, cfg.dataset);
const old = read(join(dataset, 'dataset.json'));
const paths = read(join(dataset, 'paths.json'));
const maps = read(join(dataset, 'd4.json'));
const canonical = canonicalizer(maps);
// 只在复建原 M8 数据集时沿用有序六手。混入新批次或追加排除时按局面分组。
const m8 = cfg.historical && !focused && cfg.batches.length === 1 && !cfg.exclude?.length;
const family = openingOf(maps, m8);
const core = await import(coreModule());
const rule = core.gameRule;
const { initial, grid, advance, id } = reference(core, { plan: { rule: preset } });
const encode = core.graphEncoder(initial), scratch = encode(initial, rule.legal(initial, grid)).nodes;

// 训练帧按行棋方编码，D4 去重键按固定先后手编码。
function scan(name, visit) {
  const state = { cells: new Uint8Array(81), owners: new Uint8Array(9) };
  for (const { begin, length, cells: bytes } of frameBatches(dataset, name, old.stats[name].positions)) {
    for (let b = 0; b < length * 200; b += 200) {
      const me = bytes.readFloatLE(b + 92) ? 0 : 1;
      state.current = me;
      state.nextBoard = null;
      for (let i = 0; i < 81; i++) {
        const v = bytes[b + i];
        state.cells[i] = v & 1 ? me + 1 : v & 2 ? 2 - me : 0;
      }
      for (let i = 0; i < 9; i++) {
        const v = bytes[b + 81 + i];
        state.owners[i] = v & 1 ? me : v & 2 ? 1 - me : 2;
        if (v & 16) state.nextBoard = i;
      }
      visit(canonical(state), begin + b / 200);
    }
  }
}

function holdouts() {
  const families = new Set(), positions = new Set(), prefixes = [];
  function protect(moves, full) {
    if (moves.length >= 6) {
      families.add(family(moves));
      prefixes.push(moves.slice(0, 6));
    }
    let s = initial;
    for (const [ply, move] of moves.entries()) {
      if (full && ply >= 7) positions.add(canonical(s));
      s = advance(s, move);
    }
    if (!full) positions.add(canonical(s));
  }
  const split = read(join(dataset, 'split.json'));
  for (const [i, path] of paths.entries()) if (split[i][0] !== 'train') protect(path, true);
  for (const name of ['val', 'cal', 'test']) scan(name, key => assert(positions.has(key)));
  for (const asset of cfg.historical ?? []) {
    for (const name of imported[key.split('/')[0]].exclude[asset]) {
      const data = read(join(root, asset, name));
      for (const row of data.rows ?? data) {
        if (name === 'excluded.json') families.add(family(row));
        else protect(row.moves ?? row.prefix ?? row, false);
      }
    }
  }
  for (const asset of cfg.exclude ?? []) protectGames(join(root, asset), protect);
  return { families, positions, prefixes };
}

function openings() {
  const levels = cfg.plies ?? [6, 9, 12, 15, 20, 25, 30, 37];
  if (levels.length && levels.every(n => n === 0 || n === 1)) {
    const groups = rule.symmetryGroups(initial, grid, rule.legal(initial, grid));
    const starts = levels.flatMap(n => n ? groups.map(([m]) => [id(m)]) : [[]]);
    assert(new Set(levels).size === levels.length && cfg.count === starts.length,
      '诊断起点不能重复。空盘 1 个，首步对称类 ' + groups.length + ' 个。');
    return starts;
  }
  const held = holdouts();
  const excluded = held.families;
  for (const p of paths) excluded.add(family(p));
  const engine = rule.ais.find(a => a.id === 'minimax');
  const rng = core.createRng(cfg.seed);
  const metric = preset === graph.rules['line-lead'].preset ? 'territory' : 'score';
  assert(levels.length && levels.every(n => Number.isInteger(n) && n >= 6 && n < 60));
  const rows = [];
  const focus = presetMoves(core, preset);
  const groups = cfg.balanced ? rule.symmetryGroups(initial, grid, rule.legal(initial, grid)) : null;
  for (let i = 0; i < cfg.count; ++i) {
    const length = levels[i % levels.length];
    const ai = engine.create({ budget: 'work', depth: 4, temperature: 0, strategy: old.plan.strategy }, undefined, rng);
    for (let retry = 0; ; ++retry) {
      if (retry > 500) throw Error('独立起点不足');
      const group = groups?.[i % groups.length];
      const moves = [group ? id(group[rng.int(group.length)]) : focus.length < 81 ? focus[(i+(i>>3)) % focus.length] : rng.int(81)];
      let s = advance(initial, moves[0]);
      while (moves.length < length && !rule.outcome(s, grid)) {
        const legal = rule.legal(s, grid);
        const m = rng.int(5) < (moves.length < 6 ? 4 : 2) ? legal[rng.int(legal.length)] : ai.selectMove(s, s.current);
        s = rule.apply(s, grid, m);
        moves.push(id(m));
      }
      const signature = family(moves);
      const [x, o] = core.metricCounts(s, metric);
      if (excluded.has(signature) || rule.outcome(s, grid) || rule.legal(s, grid).length < 3 ||
          Math.abs(x - o) > 1 || held.positions.has(canonical(s))) continue;
      excluded.add(signature);
      held.positions.add(canonical(s));
      rows.push(moves);
      break;
    }
  }
  return rows;
}

function symmetrize(board, row) {
  const shared = sharePolicy(maps, board, 0, row);
  const sum = row.reduce((a, b) => a + b);
  assert(sum > 0);
  for (let i = 0; i < 81; i++) {
    if (row[i]) assert(board[i] & 4, '策略含非法着法');
    row[i] /= sum;
  }
  return shared;
}

function distribution() {
  return { games: 0, results: [0, 0, 0], frames: 0, droppedGames: 0, droppedFamily: 0, droppedPosition: 0,
    retained: 0, wdl: [0, 0, 0], policy: 0, maskedLoss: 0, maskedSingle: 0 };
}

async function* gamesOf(batches, ruleId) {
  for (const { dir, config, audit } of batches) {
    assert(config.mode === 'generate' && config.rule === ruleId);
    const checkStart = checkSampling(dir, config, maps);
    if (config.settings) assert.deepEqual(config.settings, settings);
    // 日志按完成时间到达。只暂存尚未轮到的行，按编号解码以保持浮点累加顺序。
    assert.equal(config.games, audit.games);
    const lines = createInterface({ input: createReadStream(join(dir, 'games.jsonl')), crlfDelay: Infinity });
    const waiting = [];
    let next = 0;
    for await (const line of lines) {
      const id = line.startsWith('{"id":') ? Number.parseInt(line.slice(6), 10) : JSON.parse(line).id;
      assert(Number.isSafeInteger(id) && id >= next && id < config.games && !waiting[id], '对局编号重复或越界');
      waiting[id] = line;
      while (waiting[next]) {
        const game = JSON.parse(waiting[next]);
        assert.equal(game.id, next);
        waiting[next++] = undefined;
        checkStart(game);
        yield game;
      }
    }
    assert.equal(next, config.games);
  }
}

async function prepare(inputs, output) {
  if (existsSync(join(output, 'meta.json'))) throw Error('数据集已存在，请另选输出目录。');
  const batches = inputs.map(dir => ({ dir, config: read(join(dir, 'config.json')), audit: read(join(dir, 'audit.json')) }));
  const configs = batches.map(b => b.config);
  if (new Set(configs.map(c => c.name)).size !== batches.length) throw Error('自弈批次重复。');
  const config = configs.length === 1 ? configs[0] : { batches: configs };
  const sum = field => batches.reduce((n, batch) => n + batch.audit[field], 0);
  const frameCount = sum('frames');
  const held = holdouts(), slots = new Map();
  const hash = createHash('sha256').update(old.digest).update(JSON.stringify(config));
  mkdirSync(output, { recursive: true });
  function save(name, data, append = false) {
    hash.update(data);
    writeFileSync(join(output, name), data, { flag: append ? 'a' : 'w' });
  }
  const boards = Buffer.alloc(BLOCK * 200), counts = new Int32Array(frameCount * 2);
  const wdl = new Float32Array(frameCount * 3);
  // 目标宫固定时，变换后的落点只需记宫内格号。自由选宫才分配整盘。
  const routed = new Float32Array(frameCount * 9), free = new Map();
  const strata = focused ? { preset: distribution(), all: distribution() } :
    { natural: distribution(), wide: distribution(), balanced: distribution() };
  for await (const game of gamesOf(batches, old.plan.rule)) {
    const { prefix, moves, frames, winner, stratum } = game;
    assert.equal(moves.length, frames.length);
    const stats = strata[stratum], drop = held.families.has(family(prefix.concat(moves)));
    stats.games++;
    stats.results[winner]++;
    stats.frames += frames.length;
    stats.droppedGames += +drop;
    let state = prefix.reduce(advance, initial);
    for (const [j, move] of moves.entries()) {
      const { value, policy: votes, proof } = frames[j];
      assert(!rule.outcome(state, grid));
      const legal = rule.legal(state, grid);
      const chosen = legal.find(m => id(m) === move);
      assert(chosen, '非法落子');
      assert.equal(value, winner === 2 ? 0 : winner === state.current ? 1 : -1);
      const [key, map] = canonical(state, true);
      if (drop) stats.droppedFamily++;
      else if (held.positions.has(key)) stats.droppedPosition++;
      else {
        let k = slots.get(key);
        if (k === undefined) {
          k = slots.size;
          slots.set(key, k);
          const offset = k % BLOCK;
          packFrame(encode(state, legal, scratch).nodes, boards, offset * 200, map);
          if (offset === BLOCK - 1) save('train.bin', boards, k >= BLOCK);
        }
        counts[k * 2]++;
        wdl[k * 3 + 1 - value]++;
        stats.wdl[1 - value]++;
        stats.retained++;
        if (proof === -1) stats.maskedLoss++;
        else if (legal.length === 1) stats.maskedSingle++;
        else {
          // 搜索量可变，每帧先归一，再合入同一局面的其他策略票。
          const total = votes.reduce((sum, [, n]) => sum + n, 0);
          assert(total > 0 && votes.some(([m]) => m === move));
          if (state.nextBoard === null && !free.has(k)) free.set(k, new Float32Array(81));
          const wide = free.get(k);
          for (const [m, n] of votes) {
            assert(Number.isInteger(n) && n > 0 && legal.some(a => id(a) === m));
            if (wide) wide[map[m]] += n / total;
            else routed[k * 9 + map[m] % 9] += n / total;
          }
          counts[k * 2 + 1]++;
          stats.policy++;
        }
      }
      state = rule.apply(state, grid, chosen);
    }
    const result = rule.outcome(state, grid);
    assert(result && winner === (result.kind === 'win' ? result.winner : 2));
  }
  const totals = distribution();
  for (const s of Object.values(strata)) for (const [k, v] of Object.entries(s)) {
    if (Array.isArray(v)) v.forEach((n, i) => totals[k][i] += n);
    else totals[k] += v;
  }
  assert.equal(totals.frames, frameCount);
  assert.deepEqual(totals.results, ['xWins', 'oWins', 'draws'].map(sum));
  assert.equal(totals.retained + totals.droppedFamily + totals.droppedPosition, frameCount);
  assert.equal(totals.policy + totals.maskedLoss + totals.maskedSingle, totals.retained);
  const n = slots.size, overlap = [];
  assert(n > 0);
  scan('train', (key, i) => { if (slots.has(key)) overlap.push(i); });
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) wdl[i * 3 + j] /= counts[i * 2];
  }
  if (n % BLOCK) save('train.bin', boards.subarray(0, n % BLOCK * 200), n >= BLOCK);
  save('wdl.f32', wdl.subarray(0, n * 3));
  // 首次遇到局面就写定坐标。票数合并结束后，按同一顺序分块还原 81 格分布。
  let symmetric = 0, policyRows = 0;
  const policy = new Float32Array(BLOCK * 81);
  for (const { begin, length, cells } of frameBatches(output, 'train', n)) {
    policy.fill(0);
    for (let j = 0; j < length; j++) {
      const i = begin + j;
      if (!counts[i * 2 + 1]) continue;
      const board = cells.subarray(j * 200, j * 200 + 90);
      const row = policy.subarray(j * 81, (j + 1) * 81);
      const wide = free.get(i);
      if (wide) row.set(wide);
      else {
        const target = board.subarray(81).findIndex(v => v & 16); // 宫节点第 12 列标明目标宫。
        assert(target >= 0);
        row.set(routed.subarray(i * 9, i * 9 + 9), target * 9);
      }
      policyRows++;
      symmetric += +symmetrize(board, row);
    }
    save('policy.f32', policy.subarray(0, length * 81), begin > 0);
  }
  save('counts.i32', counts.subarray(0, n * 2));
  save('overlap.i32', Int32Array.from(overlap));
  const meta = { n, digest: hash.digest('hex'), old_digest: old.digest, config, totals, strata,
    repeated: totals.retained - n, policyRows, symmetric, overlap: overlap.length,
    excluded: { families: held.families.size, positions: held.positions.size } };
  if (m8) meta.excluded.m8Openings = true;
  writeFileSync(join(output, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(meta);
}

const settings = { ...core.presetSettings(preset), ...core.ANY_OPENING };
if (task === 'openings') writeFileSync(join(out, 'openings.json'), JSON.stringify(openings()));
else if (task === 'selfplay') process.stdout.write(JSON.stringify({
  settings, preset: focused ? presetMoves(core, preset) : [], excluded: holdouts().prefixes,
}));
else if (task === 'mix') await prepare(cfg.batches.map(key => join(root, key)), out);
