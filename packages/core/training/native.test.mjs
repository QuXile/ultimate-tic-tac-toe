import assert from 'node:assert/strict';
import test from 'node:test';
import { configuration as standard } from './corpus.mjs';
import { configuration as scoring, cross } from './scoring.mjs';
import { buildNative, nativeSearch, preferredBackend } from './native.mjs';
import { coreModule, pool, reference } from './reference.mjs';

const skip = preferredBackend() !== 'native';

test('同一本机程序切换规则、尺寸与算法，选点及采集棋谱与网页一致', { skip }, async () => {
  const source = coreModule(), core = await import(source);
  const native = buildNative(standard(source, core, 'native'));
  for (const [worker, configuration] of [['./sample.mjs', standard], ['./scoring.mjs', scoring], ['./scoring.mjs', cross.configuration]]) {
    const plan = configuration(source, core, 'native');
    plan.budget = { depth: 7, iterations: 4096, after: 36, late: { depth: 8, iterations: 8192 } };
    const isCross = configuration === cross.configuration;
    async function generate(accelerator) {
      const games = [], ids = Array.from({ length: isCross ? 20 : 6 }, (_, i) => i);
      await pool(new URL(worker, import.meta.url), 1, { source, plan, accelerator },
        () => ids.shift(), row => games.push(row));
      return games;
    }
    const games = await generate(native);
    assert.deepEqual(games, await generate());
    if (isCross) {
      const reader = cross.corpus(core, plan);
      for (const row of games) {
        reader.check(row, row.index);
        reader.replay(row);
      }
      assert.equal(new Set(games.filter(r => r.tactic).map(r => r.tactic)).size, 4);
      const row = games[0];
      assert.throws(() => reader.replay({ ...row, spanning: [row.spanning[0] + 1, row.spanning[1]] }));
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
      const { strategy } = core.searchProfile(s);
      for (const [engine, name] of ['minimax', 'mcts'].entries()) {
        const budget = { strategy, budget: 'work', depth: 3, iterations: 512, temperature: 0 };
        const ai = rule.ais.find(a => a.id === name).create(budget, undefined, core.createRng(89));
        const m = ai.selectMove(s, s.current);
        assert.equal(await search(s, engine, core.createRng(89), 3, 512, undefined, strategy), m.board * s.grid.cells + m.cell, preset + ' ' + name);
      }
    }
  } finally { await search.close(); }
});
