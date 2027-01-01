import { load, advance } from './engine.mjs';

function cases(b) {
  const tests = new Map();
  const rule = b.gameRule;
  for (const [label, preset] of [
    ['标准', 'standard-default'], ['积分', 'scoring-default'], ['宫间', 'scoring-cross-balanced'],
    ['抢宫', 'conquest-default'], ['组合', 'line-points'],
  ]) {
    for (const [size, iterations] of [[3, 2000], [4, 600], [5, 300]]) {
      const state = rule.create({ ...b.presetSettings(preset), ...b.ANY_OPENING, cols: size, rows: size });
      const rng = b.createRng(990);
      // 计量模拟工作量。只选点时，对称合并后可能只需一次模拟。
      tests.set(`MCTS ${label} ${size}×${size} / ${iterations} 次`, () =>
        b.mctsSearch(rule, state, { iterations, rng, ...b.MCTS_TUNING_DEFAULTS }));
    }
  }
  for (const [label, preset, extra] of [
    ['归属转移', 'standard-default', { banX: 'never', banO: 'never', ownership: 'lead', routing: 'flipY' }],
    ['宫间积分', 'scoring-cross-balanced', { unavailable: 'free' }],
  ]) {
    const settings = { ...b.presetSettings(preset), cols: 4, rows: 3, k: 3, ...b.ANY_OPENING, ...extra };
    const state = advance(b, rule, settings, 45, 3519);
    const rng = b.createRng(990);
    tests.set(`快速模拟 ${label} 4×3 / 2000 次`, () => b.estimateWinRateMcts(rule, state.grid, state, {
      budget: { playouts: 2000, timeLimitMs: 0 }, rng,
    }));
    const ai = rule.ais.find(a => a.id === 'minimax').create({ strategy: b.specializedStrategy(b.searchProfile(state), 'minimax').id, budget: 'work', depth: 6, temperature: 0 }, undefined, rng);
    tests.set(`Minimax ${label} 4×3 / 6 层`, () => ai.selectMove(state, state.current));
  }
  let seed = 0;
  for (const [preset, label] of [
    ['scoring-default', '积分'], ['standard-default', '标准'], ['conquest-default', '抢宫'], ['line-points', '组合'],
  ]) {
    for (const side of [3, 4]) {
      const repeats = side === 3 ? 2 : preset === 'scoring-default' ? 18 : 1;
      const settings = { ...b.presetSettings(preset), ...b.ANY_OPENING, cols: side, rows: side, k: side === 4 && preset !== 'scoring-default' ? 3 : 0 };
      const states = (side === 3 ? [0, 6, 12] : [0]).map(
        step => advance(b, rule, settings, step, 0x5eed0000 + ++seed * 101),
      );
      const ai = rule.ais.find(a => a.id === 'minimax').create({
        strategy: b.specializedStrategy(b.searchProfile(states[0]), 'minimax').id, budget: 'work', depth: side === 3 ? 6 : 4, temperature: 0,
      }, undefined, b.createRng(312));
      tests.set(`Minimax ${label} ${side}×${side} / ${states.length * repeats} 次`, () => {
        for (let i = 0; i < repeats; i++) {
          for (const state of states) ai.selectMove(state, state.current);
        }
      });
    }
  }
  for (const size of [3, 5]) {
    const settings = { ...rule.defaults(), cols: size, rows: size };
    const grid = rule.grid(settings);
    const ruleId = rule.meta.id;
    const host = new b.WorkerAIHost({ ruleId, createChannel() { throw new Error('双人局不应搜索'); } });
    const session = new b.Session(rule, host, {
      settings, ruleId, ruleVersion: rule.meta.version,
      seats: [{ kind: 'human' }, { kind: 'human' }], maxMoves: grid.cells * grid.boards,
    });
    session.start();
    const rng = b.createRng(42);
    for (const plies of [0, Math.floor(grid.cells * grid.boards / 2)]) {
      for (let i = 0; i < plies; i++) {
        const moves = session.snapshot().legal;
        if (!moves.length) break;
        session.play(moves[rng.int(moves.length)]);
      }
      const base = { ...session.snapshot(), displayOutcome: null, showAhead: false, rates: [], rateWall: [] };
      tests.set(`棋盘投影 ${size}×${size} 第 ${base.archive.cursor} 步 / 800 次`, () => {
        for (let i = 0; i < 800; i++) {
          const snap = { ...base };
          b.boardCells(snap);
          b.boardsOf(snap);
        }
      });
    }
    if (size === 5) {
      const snap = session.snapshot();
      const at = snap.archive.cursor - 12;
      const branch = snap.archive.branch;
      const state = b.position(rule, snap.archive, grid, at);
      const next = b.optionOn(snap.archive, branch, at).move;
      const move = rule.legal(state, grid).find(m => b.encodeMove(m) !== next);
      if (!move || !session.forkMove(move, branch, at).ok) throw Error('无法创建图表对照分支');
      const side = session.snapshot();
      const main = { ...side, archive: { ...side.archive, branch, cursor: snap.archive.cursor } };
      tests.set(`长分支图表 ${snap.archive.cursor} / ${at + 1} 步往返 20 次`, () => {
        for (let i = 0; i < 20; i++) {
          b.chartView(main, rule, [], []);
          b.chartView(side, rule, [], []);
        }
      });
      let raw = null, writes = 0;
      const sync = new b.SaveSync({
        getItem: () => raw,
        setItem: (_, text) => { raw = text; writes++; },
      }, () => { throw Error('单标签不应产生冲突'); });
      const row = b.saveRow(side.archive, rule, 'sample', 0, 1);
      const list = sync.write(b.addSave(sync.read(), row));
      for (let i = 0; i < 20; i++) sync.write(list);
      console.log('写入分支存档并重复提交 20 次，实际写入', writes, '次，每次', Buffer.byteLength(raw), '字节');
      session.switchBranch(branch);
    }
    const length = session.snapshot().archive.cursor;
    for (let i = 1; i < length; i += 11) session.setNote(i, '备注 ' + i);
    const frames = Array.from({ length: length + 1 }, (_, step) => {
      session.jumpTo(step);
      return { ...session.snapshot(), showAhead: !!(step % 2) };
    });
    tests.set(`带备注棋谱和棋盘 ${size}×${size} 共 ${length} 步 / 翻步 800 次`, () => {
      for (let i = 0; i < 800; i++) {
        const snap = { ...frames[i % frames.length] };
        b.historyRows(snap);
        b.boardCells(snap);
        b.boardsOf(snap);
      }
    });
    session.dispose();
  }
  return tests;
}

const probes = `
  export { specializedStrategy } from '@uttt/core'
  export { estimateWinRateMcts } from './packages/core/src/winRate'
  export { mctsSearch, MCTS_TUNING_DEFAULTS } from './packages/core/src/ai/mcts'
  export * as wasm from './packages/core/src/ai/wasm'
  export { boardCells, boardsOf, historyRows } from './apps/web/src/lib/decide'
  export { addSave, saveRow, position, optionOn } from '@uttt/core'
  export { encodeMove } from './packages/core/src/grid'
  export { chartView } from './apps/web/src/lib/chart/view'
  export { SaveSync } from './apps/web/src/lib/saves/saveSync'
`;
const builds = [];
for (const path of [process.argv[2], '.'].filter(Boolean)) builds.push({ path, engine: await load(path, probes) });
console.log(builds.map(({ path }) => path + ' Wasm').join(' → '));
const suites = builds.map(({ engine }) => cases(engine));
for (const name of suites[0].keys()) {
  if (!suites.every(s => s.has(name))) continue;
  const times = suites.map(() => []);
  const samples = name.startsWith('棋盘投影') ? 5 : 9;
  for (let i = -2; i < samples; i++) {
    for (let j = 0; j < suites.length; j++) {
      const index = (j + i + 2) % suites.length;
      const run = suites[index].get(name);
      const start = performance.now();
      run();
      if (i >= 0) times[index].push(performance.now() - start);
    }
  }
  const ms = times.map(values => values.sort((a, b) => a - b)[Math.floor(samples / 2)]);
  const speedup = ms.length > 1 ? '  ' + (ms[0] / ms[1]).toFixed(2) + '×' : '';
  console.log(name, ms.map(t => t.toFixed(2) + ' ms').join(' → ') + speedup);
}

for (const { path, engine: b } of builds) {
  for (const preset of b.BUILTIN_PRESETS) {
    const rule = b.gameRule;
    const state = rule.create(b.presetSettings(preset));
    const { nodes } = b.mctsSearch(rule, state, {
      iterations: 100_000, rng: b.createRng(13), ...b.MCTS_TUNING_DEFAULTS,
    });
    const heap = b.wasm.searchMemory?.();
    console.log(path, preset.name, nodes, '节点', heap ? 'Wasm 线性内存 ' + (heap / 1048576).toFixed(2) + ' MiB' : '');
  }
}
