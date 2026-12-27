import assert from 'node:assert/strict';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { canonicalizer, openingSets } from './prepare.mjs';
import { openingKey } from './corpus.mjs';
import { coreModule, reference } from './reference.mjs';

const dirs = process.argv.slice(2);
if (dirs[0] === '--report') {
  const [, dir, root] = dirs;
  await verifyReport(dir, root);
  process.exit(0);
}
const verify = dirs[0] === '--verify';
if (verify) dirs.shift();
if (!dirs.length) throw Error('请指定待验收的自我对弈目录');
const core = await import(coreModule());
const rule = core.gameRule;
async function verifyReport(dir, root) {
  const { task, config, id } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert(/^(standard|local-lines)\//.test(id), '该规则暂不支持对战报告');
  const api = await import(coreModule());
  const plan = { rule: id.startsWith('standard/') ? 'standard-default' : 'scoring-uttt' };
  const { initial, advance, grid, rule } = reference(api, { plan });
  function replay(moves) {
    const end = moves.reduce(advance, initial);
    const result = rule.outcome(end, grid);
    assert(result, '棋谱未结束');
    return result.kind === 'win' ? result.winner : 2;
  }
  if (task === 'holdout') {
    const seen = new Set();
    for await (const line of createInterface({ input: createReadStream(join(dir, 'games.jsonl')) })) {
      const row = JSON.parse(line);
      assert(!seen.has(row.index));
      assert.equal(row.engines.length, row.moves.length - row.start);
      assert.equal(replay(row.moves), row.winner);
      seen.add(row.index);
    }
    console.log(id, seen.size, '局留出棋谱重放通过');
    return;
  }
  const starts = JSON.parse(readFileSync(join(root, config.openings, 'openings.json'), 'utf8'));
  const { rows, wdl } = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  const counts = [0, 0, 0];
  assert.equal(2 * rows.length, config.games);
  for (const [i, pair] of rows.entries()) {
    assert.equal(pair.index, config.start + i);
    const prefix = starts[pair.index];
    assert.equal(pair.games.length, 2);
    for (const [j, game] of pair.games.entries()) {
      const side = game.side ?? j;
      const moves = game.side == null ? game.moves : pair.prefix.concat(game.moves);
      assert.equal(side, task === 'match' ? j : (pair.index ^ j) & 1);
      assert.deepEqual(moves.slice(0, prefix.length), prefix);
      const winner = replay(moves);
      const result = winner === 2 ? 2 : winner ^ side;
      if (task === 'match') assert.equal(winner, game.winner);
      else assert.equal(result, game.result);
      counts[[0, 2, 1][result]]++;
    }
  }
  assert.deepEqual(counts, wdl);
  console.log(id, config.games, '局换边棋谱重放通过', counts);
}

const settings = dir => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
const plan = settings(dirs[0]);
assert(['standard-default', 'scoring-uttt'].includes(plan.rule), '该规则暂不支持自弈');
const { grid, initial, advance, id } = reference(core, { plan: { rule: plan.rule } });
const images = rule.legal(initial, grid).map(m => core.symmetricPositions(grid, m.board, m.cell));
const maps = Array.from({ length: 8 }, (_, i) => images.map(row => row[i]));
const exact = canonicalizer([maps[0]]), canonical = canonicalizer(maps);
const family = path => maps.map(m => String.fromCharCode(...path.map(i => m[i]))).sort()[0];
const opening = path => openingKey(maps, path);
const valueOf = (winner, side) => winner === 2 ? 0 : winner === side ? 1 : -1;

function solve(state) {
  const result = rule.outcome(state, grid);
  if (result) return result.kind === 'win' ? valueOf(result.winner, state.current) : 0;
  let best = -1;
  for (const move of rule.legal(state, grid)) {
    best = Math.max(best, -solve(rule.apply(state, grid, move)));
    if (best === 1) break;
  }
  return best === 0 ? 0 : best;
}

function checkFrame(state, move, frame, winner, limit, stats) {
  const { policy, value, proof, visits, reused } = frame;
  assert.equal(value, valueOf(winner, state.current), '胜负标签与当前行棋方不符');
  assert(Number.isInteger(visits) && visits >= 1 && visits <= limit);
  assert(Number.isInteger(reused) && reused >= 0 && reused <= visits);
  assert([null, 1, 0, -1].includes(proof));
  const legal = new Set(rule.legal(state, grid).map(id));
  let votes = 0;
  for (const entry of policy) {
    const [m, count] = entry;
    assert(entry.length === 2 && legal.delete(m), '策略出现重复或非法着法');
    assert(Number.isInteger(count) && count > 0);
    votes += count;
  }
  assert(votes <= visits && policy.some(([m]) => m === move), '访问量异常或实着没有标签');
  stats.visits += visits;
  stats.reused += reused;
  stats.multiple += policy.length > 1;
  if (proof !== null) {
    stats.proven++;
    const empty = state.cells.reduce((n, c, i) => n + (!c && state.owners[Math.floor(i / 9)] === null), 0);
    if (empty <= 5) {
      assert.equal(proof, solve(state), '残局证明与完整规则穷举不符');
      stats.solvedChecks++;
    }
  }
}

function arena(rows) {
  const scores = [];
  const counts = side => [1, 0, -1].map(v => rows.filter(r => (side == null || r.side === side) && r.value === v).length);
  for (let i = 0; i < rows.length; i += 2) {
    const a = rows[i], b = rows[i + 1];
    assert.deepEqual(a.prefix, b.prefix, '换边前后开局不符');
    assert.notEqual(a.side, b.side, '没有交换先后手');
    scores.push((2 + a.value + b.value) / 4);
  }
  const pairs = scores.length, seed = 378912, samples = 5000, rng = core.createRng(seed);
  const boot = Array.from({ length: samples }, () => scores.reduce(s => s + scores[rng.int(pairs)], 0) / pairs);
  boot.sort((a, b) => a - b);
  return { pairs, wdl: counts(), asX: counts(0), asO: counts(1), score: scores.reduce((a, b) => a + b) / pairs,
    ci95: pairs > 1 ? [boot[125], boot[4874]] : null, samples, seed };
}

function diversity(n, raw, d4) {
  return { unique: raw.size, uniqueD4: d4.size, duplicateRate: (n - raw.size) / n,
    duplicateRateD4: (n - d4.size) / n };
}

for (const dir of dirs) {
  const { mode, games, visits, start, rule: ruleId } = settings(dir);
  assert.equal(ruleId, plan.rule, '请分规则复盘');
  const generate = mode === 'generate';
  const standard = ruleId === 'standard-default';
  const scoring = ruleId === 'scoring-uttt';
  const meta = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const saved = verify && JSON.parse(readFileSync(join(dir, 'audit.json'), 'utf8'));
  const stratified = generate && (meta.id.includes('/games/') || Object.keys(saved?.mix?.strata ?? {}).length > 0);
  const refs = meta.config.openings ? [meta.config.openings] : Object.keys(meta.parents).filter(k => k.includes('/evaluations/'));
  let starts = generate ? [] : refs.flatMap(k => openingSets(join(dir, '../../..', k)));
  assert(generate || mode === 'arena');
  assert(Number.isSafeInteger(games) && games > 0 && (generate || games % 2 === 0));
  const states = new Set(), statesD4 = new Set(), paths = new Set(), pathsD4 = new Set();
  const first = new Map(), classes = new Map(), families = new Set();
  const rows = new Map(), results = [0, 0, 0];
  const search = { visits: 0, reused: 0, multiple: 0, proven: 0, solvedChecks: 0 };
  const mix = { retries: 0, freshBeyondBase: 0, inheritedOnly: 0, fullBudget: 0, strata: {}, balanced: {} };
  const frequency = new Map();
  let turns = 0;
  const input = createInterface({ input: createReadStream(join(dir, 'games.jsonl')), crlfDelay: Infinity });
  for await (const line of input) {
    const { id, prefix, moves, frames, side, winner, stratum, retries } = JSON.parse(line);
    assert(Number.isInteger(id) && id >= 0 && id < games && !rows.has(id), '对局编号重复或越界');
    assert(Array.isArray(prefix) && Array.isArray(moves) && moves.length > 0 && (side === 0 || side === 1));
    if (generate) {
      assert(!side && frames.length === moves.length);
      if (!stratified) assert.equal(prefix.length, 0);
      else if (standard) {
        const kind = id%5;
        assert.equal(prefix.length, +(kind >= 2));
        assert.equal(stratum, kind === 0 ? 'natural' : kind === 1 ? 'wide' : 'balanced');
      } else if (scoring) {
        assert.equal(prefix.length, 1);
        assert.equal(stratum, id % 5 < 3 ? 'preset' : 'all');
        if (id%5 < 3) assert([37, 39, 41, 43].includes(prefix[0]));
      } else assert(!prefix.length);
    }
    else {
      const index = start + Math.floor(id / 2);
      starts = starts.filter(set => isDeepStrictEqual(prefix, set[index]));
      assert(starts.length, '起点与固定开局集不符');
      assert.equal(side, (index ^ id) & 1, '换边顺序错误');
    }
    const path = prefix.concat(moves);
    if (stratified) {
      const key = opening(path), n = (frequency.get(key) ?? 0) + 1;
      frequency.set(key, n);
      assert(n <= (scoring ? 8 : 4) && !pathsD4.has(family(path)), '开局过度集中或棋谱重复');
      const stats = mix.strata[stratum] ??= { xdo: [0, 0, 0], center: 0, retries: 0 };
      stats.xdo[[0, 2, 1][winner]]++;
      stats.center += +(path[0] === 40);
      stats.retries += retries;
      mix.retries += retries;
      if (stratum === 'balanced' || stratum === 'all') {
        const orbit = Math.min(...images[prefix[0]]);
        (mix.balanced[orbit] ??= [0, 0, 0])[[0, 2, 1][winner]]++;
      }
      for (const frame of frames) {
        mix.freshBeyondBase += +(frame.visits > visits && frame.visits > frame.reused);
        mix.inheritedOnly += +(frame.visits === frame.reused);
        mix.fullBudget += +(frame.visits === 2*visits);
      }
    }
    let state = initial;
    for (const [ply, move] of path.entries()) {
      try {
        assert(!rule.outcome(state, grid), '终局后继续落子');
        if (ply >= prefix.length) {
          if (generate) checkFrame(state, move, frames[ply - prefix.length], winner, visits*2, search);
          states.add(exact(state));
          statesD4.add(canonical(state));
        }
        state = advance(state, move);
      } catch (e) { throw Error(`第 ${id} 号对局第 ${ply + 1} 手异常`, { cause: e }); }
    }
    const result = rule.outcome(state, grid);
    assert(result, '对局提前结束');
    assert.equal(winner, result.kind === 'win' ? result.winner : 2, '记录结果与实际终局不同');
    results[winner]++;
    rows.set(id, { prefix, side, value: valueOf(winner, side) });
    turns += moves.length;
    paths.add(String.fromCharCode(...path));
    pathsD4.add(family(path));
    families.add(opening(path));
    const orbit = Math.min(...images[path[0]]);
    first.set(path[0], (first.get(path[0]) ?? 0) + 1);
    classes.set(orbit, (classes.get(orbit) ?? 0) + 1);
  }
  assert.equal(rows.size, games, '未生成完整对局');
  if (stratified && standard && games % 25 === 0) {
    assert.equal(Object.keys(mix.balanced).length, 15);
    for (const counts of Object.values(mix.balanced)) assert.equal(counts.reduce((a, b) => a + b), games / 25);
  }
  const common = map => [...map].sort(([a, x], [b, y]) => y - x || a - b).slice(0, 8);
  const [xWins, oWins, draws] = results;
  const report = { mode, games, moves: turns, frames: generate ? turns : 0, xWins, oWins, draws, drawRate: draws / games,
    paths: diversity(games, paths, pathsD4), positions: diversity(turns, states, statesD4),
    openings: { moves: first.size, classes: classes.size, families: families.size, top: common(first), topD4: common(classes) },
    ...(generate ? { mix } : {}),
    ...(generate ? { search } : { arena: arena(Array.from({ length: games }, (_, i) => rows.get(i))) }) };
  if (verify) {
    for (const k of ['games', 'xWins', 'oWins', 'draws', 'frames']) assert.equal(report[k], saved[k]);
    console.log(dir, games, '局均已重放');
    continue;
  }
  writeFileSync(join(dir, 'audit.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(dir, JSON.stringify(report));
}
