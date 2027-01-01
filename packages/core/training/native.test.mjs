import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { teachers } from './arena.mjs';
import { buildNative, compile, nativeSearch, preferredBackend } from './native.mjs';
import { coreModule, pool, reference } from './reference.mjs';

const skip = preferredBackend() !== 'native';

function checkSolver(core, plan, games) {
  const request = new Int32Array(core.REQUEST_WORDS);
  const { initial, advance, grid, rule } = reference(core, { plan });
  const encode = core.graphEncoder(initial);
  core.writePosition(request, initial);
  const frames = games.map(({ moves }) => {
    const row = Buffer.alloc(88);
    row.set(moves.slice(0, -1));
    row[81] = moves.length - 1;
    return row;
  });
  const result = execFileSync(compile('solve'), ['80000'], {
    input: Buffer.concat([Buffer.from(request.buffer), ...frames]), windowsHide: true,
  });
  assert.equal(result.length, 288 * games.length);
  let solved = 0;
  games.forEach(({ moves, winner }, i) => {
    const state = moves.slice(0, -1).reduce(advance, initial);
    const { nodes } = encode(state, rule.legal(state, grid));
    const packed = result.subarray(i * 288, i * 288 + 200);
    for (let j = 0; j < 90; j++) {
      let mask = 0;
      for (let bit = 0; bit < 5; bit++) mask |= nodes[j * core.GRAPH_WIDTH + 8 + bit] << bit;
      assert.equal(packed[j], mask, plan.rule + ' 第 ' + j + ' 个节点的棋子或合法掩码不符');
    }
    assert.equal(packed.readUInt16LE(90), 0);
    assert.deepEqual(packed.subarray(92), Buffer.from(nodes.buffer, nodes.byteLength - 108));
    if (!result[288 * i + 281]) return;
    const player = (moves.length - 1) % 2;
    assert.equal(result[288 * i + 200 + moves.at(-1)], winner === 2 ? 2 : player === winner ? 1 : 3);
    solved++;
  });
  assert(solved > 0);
}

test('连线数领先采集跟随预设，旧首步组只可完整重放', async () => {
  const source = coreModule(), core = await import(source);
  const teacher = teachers['line-lead'];
  const plan = teacher.configuration(source, core, 'wasm');
  const start = core.gameRule.create(core.presetSettings('standard-lead'));
  assert.deepEqual(plan.focus, core.gameRule.legal(start, start.grid).map(m => m.board * 9 + m.cell));
  const old = { ...plan, version: 2, focus: [12, 14, 28, 34, 46, 52, 66, 68] };
  teacher.assertPlan(old, source, core, { replay: true });
  assert.throws(() => teacher.assertPlan(old, source, core));
  assert.throws(() => teacher.assertPlan({ ...old, focus: old.focus.slice(1) }, source, core, { replay: true }));
});

test('同一本机程序切换规则、尺寸与算法，选点及采集棋谱与网页一致', { skip }, async () => {
  const source = coreModule(), core = await import(source);
  const native = buildNative(teachers.standard.configuration(source, core, 'native'));
  compile('puct');
  for (const [rule, teacher] of Object.entries(teachers)) {
    const worker = rule === 'standard' ? './sample.mjs' : './scoring.mjs';
    const plan = teacher.configuration(source, core, 'native');
    plan.budget = { depth: 7, iterations: 4096, after: 36, late: { depth: 8, iterations: 8192 } };
    async function generate(accelerator) {
      const games = [], ids = Array.from({ length: plan.strategy ? 20 : 6 }, (_, i) => i);
      await pool(new URL(worker, import.meta.url), 1, { source, plan, accelerator },
        () => ids.shift(), row => games.push(row));
      return games;
    }
    const games = await generate(native);
    assert.deepEqual(games, await generate());
    checkSolver(core, plan, games);
    if (plan.strategy) {
      const reader = teacher.corpus(core, plan);
      for (const row of games) {
        reader.check(row, row.index);
        reader.replay(row);
      }
      assert.equal(new Set(games.filter(r => r.tactic).map(r => r.tactic)).size, 4);
      const row = games[0];
      if (rule === 'cross-lines') assert.throws(() => reader.replay({ ...row, spanning: [row.spanning[0] + 1, row.spanning[1]] }));
      else assert.throws(() => reader.check({ ...row, kind: 'natural' }, row.index));
    }
  }
  const search = nativeSearch(core, native);
  try {
    const settings = { ...core.gameRule.defaults(), cols: 2, rows: 2 };
    const tiny = reference(core, { plan: { rule: 'standard-default', settings } });
    const forced = [0, 1, 4, 2, 8, 6].reduce(tiny.advance, tiny.initial);
    let visits;
    const labels = rows => { visits = rows; };
    assert.equal(await search(forced, 1, core.createRng(1), 0, 512, labels, 'line'), 11);
    assert.deepEqual(visits, [], '标注时，战术筛选后唯一的应手不产生搜索分布');
    await search(tiny.initial, 1, core.createRng(1), 0, 512, labels);
    assert(visits.length > 1);
    const rule = core.gameRule;
    for (const [preset, settings] of [
      ['conquest-default', { banX: 'owned', banO: 'ownLine', ownership: 'lead' }],
      ['scoring-cross-balanced', { cols: 5, rows: 5, k: 3 }],
      ['standard-default', { cols: 4, rows: 3, k: 2, routing: 'flipY' }],
      ['line-points', { macroK: 2, crossK: 4, limit: 32 }],
      ...core.BUILTIN_PRESETS.map(p => [p.id, {}]),
    ]) {
      const s = rule.create({ ...core.presetSettings(preset), ...settings, ...core.ANY_OPENING });
      const profile = core.searchProfile(s);
      for (const [engine, name] of ['minimax', 'mcts'].entries()) {
        const strategy = core.specializedStrategy(profile, name).id;
        const budget = { strategy, budget: 'work', depth: 3, iterations: 512, temperature: 0 };
        const ai = rule.ais.find(a => a.id === name).create(budget, undefined, core.createRng(89));
        const m = ai.selectMove(s, s.current);
        assert.equal(await search(s, engine, core.createRng(89), 3, 512, undefined, strategy), m.board * s.grid.cells + m.cell, preset + ' ' + name);
      }
    }
  } finally { await search.close(); }
});
