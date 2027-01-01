import { createRng, gameRule as rule, graphEncoder, presetSettings, symmetricPositions } from '@uttt/core';
import graph from '@uttt/core/graph.json' with { type: 'json' };
import { difference } from './compare.mjs';
import { models } from '../models/catalog';
import { openModel } from '../models/loader';

// 重放同一条合法路线的八种朝向，不需要训练库或检验集。
function samples(settings, seed, steps) {
  const root = rule.create(settings), { grid } = root;
  const encode = graphEncoder(root);
  const rng = createRng(seed);
  const images = Array.from({ length: grid.boards * grid.cells },
    (_, i) => symmetricPositions(grid, Math.floor(i / grid.cells), i % grid.cells));
  const states = Array(graph.symmetry.transforms).fill(root);
  const inputs = [];
  for (let step = 1; step <= steps.at(-1); step++) {
    const legal = rule.legal(states[0], grid);
    if (!legal.length) throw Error('固定路线无法到达目标步数');
    const { board, cell } = legal[rng.int(legal.length)];
    for (let n = 0; n < states.length; n++) {
      const id = images[board * grid.cells + cell][n];
      const next = rule.apply(states[n], grid, { board: Math.floor(id / grid.cells), cell: id % grid.cells });
      states[n] = next;
      if (steps.includes(step)) inputs.push({ input: encode(next, rule.legal(next, grid)), transform: n });
    }
  }
  return { inputs, images };
}

export async function collect(load, { seed, steps }, reference) {
  const result = {};
  for (const { id, verified, experimental, heads, symmetric } of models) {
    const settings = presetSettings(verified[0] ?? experimental[0]);
    const { inputs, images } = samples(settings, seed, steps);
    const predict = await load(id, rule, settings);
    if (!!predict.symmetric !== !!symmetric) throw Error('模型对称性与清单不一致 ' + id);
    const plain = reference && await openModel(reference.runtime, reference.read(id), id, heads);
    const values = [], onnx = [];
    let d4 = 0, original;
    try {
      for (const { input, transform } of inputs) {
        const { wdl, policy } = await predict(input);
        const row = [...wdl, ...(policy ?? [])];
        if (row.length !== 3 + (heads === 'dual' ? images.length : 0)) throw Error('模型输出维数错误 ' + id);
        values.push(...row);
        if (!transform) original = row;
        else d4 = Math.max(d4, difference(original, [...wdl, ...(policy?.map((_, i) => policy[images[i][transform]]) ?? [])]));
        if (plain) {
          const raw = await plain.predict(input);
          onnx.push(...raw.wdl, ...(raw.policy ?? []));
        }
      }
      result[id] = { values, onnx, d4, kernel: predict.kernel };
    } finally { await plain?.session.release(); }
  }
  return result;
}
