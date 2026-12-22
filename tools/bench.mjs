import { load, advance } from './engine.mjs';

function cases(b) {
  const tests = new Map();
  for (const [label, rule, crossLines] of [
    ['标准', b.standardRule, false], ['积分', b.scoringRule, false], ['跨宫', b.scoringRule, true],
    ['抢宫', b.conquestRule, false],
  ]) {
    for (const [size, iterations] of [[3, 2000], [4, 600], [5, 300]]) {
      const state = rule.create({ ...rule.defaults(), cols: size, rows: size, crossLines });
      const ai = rule.ais.find(a => a.id === 'mcts').create({ iterations, budget: 'work', timeLimitMs: 0 }, undefined, b.createRng(990));
      tests.set(`MCTS ${label} ${size}×${size} / ${iterations} 次`, () => ai.selectMove(state, state.current));
    }
  }
  let seed = 0;
  for (const [rule, label] of [
    [b.scoringRule, '积分'],
    [b.standardRule, '标准'],
    [b.conquestRule, '抢宫'],
  ]) {
    for (const side of [3, 4]) {
      const repeats = side === 3 ? 2 : rule === b.scoringRule ? 18 : 1;
      const settings = { ...rule.defaults(), cols: side, rows: side, k: side === 4 && rule !== b.scoringRule ? 3 : 0 };
      const states = (side === 3 ? [0, 6, 12] : [0]).map(
        step => advance(b, rule, settings, step, 0x5eed0000 + ++seed * 101),
      );
      const ai = rule.ais.find(a => a.id === 'minimax').create({
        budget: 'work', depth: side === 3 ? 6 : 4, temperature: 0,
      }, undefined, b.createRng(312));
      tests.set(`Minimax ${label} ${side}×${side} / ${states.length * repeats} 次`, () => {
        for (let i = 0; i < repeats; i++) {
          for (const state of states) ai.selectMove(state, state.current);
        }
      });
    }
  }
  for (const size of [3, 5]) {
    const rule = b.standardRule;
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
    session.dispose();
  }
  return tests;
}

const suites = [];
if (process.argv[2]) suites.push(cases(await load(process.argv[2])));
suites.push(cases(await load()));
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

for (const path of [process.argv[2], '.'].filter(Boolean)) {
  const b = await load(path);
  for (const rule of b.RULES) {
    const state = rule.create(rule.defaults());
    const { tree } = b.growMctsTree(rule, state, {
      iterations: 100_000, rng: b.createRng(13), ...b.MCTS_TUNING_DEFAULTS,
    });
    console.log(path, rule.meta.name, tree.size, '节点，搜索树缓冲区', (tree.byteLength / 1048576).toFixed(2), 'MiB');
  }
}
