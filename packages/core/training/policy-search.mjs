import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { buildNative, nativeSearch } from './native.mjs';
import { coreModule, pool, reference, workerCount } from './reference.mjs';
import * as standard from './corpus.mjs';
import * as local from './scoring.mjs';

if (isMainThread) {
  const [, , rule, file] = process.argv;
  assert(['standard', 'local-lines'].includes(rule), '该规则暂不支持策略标注');
  const cfg = JSON.parse(readFileSync(file));
  const jobs = JSON.parse(readFileSync(0));
  const source = coreModule(), core = await import(source);
  const plan = (rule === 'standard' ? standard : local).configuration(source, core, 'native');
  const accelerator = buildNative(plan);
  let index = 0;
  const result = [];
  await pool(new URL(import.meta.url), workerCount(), { source, plan, accelerator, cfg },
    () => index < jobs.length ? { ...jobs[index], order: index++ } : undefined,
    ({order, row}) => { result[order] = row; });
  console.log(JSON.stringify(result));
} else {
  const { source, plan, accelerator, cfg } = workerData;
  const core = await import(source), { initial, grid, advance, id, maps } = reference(core, {plan});
  const search = nativeSearch(core, accelerator);
  parentPort.on('message', async ({ i, order, moves }) => {
    const ply = moves.length, seed = core.createRng(cfg.seed + i);
    const state = moves.reduce(advance, initial);
    const legal = core.gameRule.legal(state, grid).map(id);
    assert(legal.length > 1 && ply >= 3);
    const proofs = new Map(), runs = [];
    const orientations = Array.from({length:8}, (_,j) => j);
    const rng = () => core.createRng(seed.int(2 ** 32));
    function rotate() {
      const map = maps[orientations.splice(seed.int(orientations.length), 1)[0]];
      return { s: moves.map(m => map[m]).reduce(advance, initial), undo: m => map.indexOf(m) };
    }
    async function sample(budget) {
      const { s, undo } = rotate();
      let root = [];
      const pick = undo(await search(s, 1, rng(), 0, budget, children => { root = children; }));
      assert(legal.includes(pick));
      const visits = [];
      for (const c of root) {
        const m = undo(id(c.move));
        assert(legal.includes(m));
        if (c.outcome) {
          const proof = c.outcome.kind === 'draw' ? 0 : c.outcome.winner === state.current ? 1 : -1;
          if (proofs.has(m)) assert.equal(proofs.get(m), proof);
          proofs.set(m, proof);
        }
        visits.push([m, c.visits, c.value]);
      }
      runs.push({ pick, budget, visits });
      return pick;
    }
    const a = await sample(cfg.visits);
    const forced = !runs[0].visits.length;
    const won = () => [...proofs.values()].includes(1);
    const complete = () => proofs.size === legal.length;
    if (!forced && !won() && !complete()) {
      const b = await sample(cfg.visits);
      if (cfg.extra && !won() && !complete()) {
        const { s, undo } = rotate();
        const d = plan.budget;
        const mini = undo(await search(s, 0, rng(), ply >= d.after ? d.late.depth : d.depth, 0));
        if (a !== b || a !== mini) await sample(cfg.extra);
      }
    }
    const proof = won() ? 1 : complete() ? Math.max(...proofs.values()) : 2;
    const row = Array(82).fill(0);
    row[0] = proof;
    for (const run of runs) for (const [m, n] of run.visits) {
      if (proof === 2 || proofs.get(m) === proof) row[1+m] += n;
    }
    if (!row.slice(1).some(Boolean)) row[1+a] = 1;
    parentPort.postMessage({ order, row });
  });
}
