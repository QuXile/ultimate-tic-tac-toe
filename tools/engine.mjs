import { buildSync } from 'esbuild';
import { resolve } from 'node:path';
export async function load(path = '.') {
  const root = resolve(path);
  const bundle = buildSync({
    bundle: true, write: false, format: 'esm', platform: 'node',
    alias: { '@uttt/core': resolve(root, 'packages/core/src/index.ts') },
    stdin: {
      resolveDir: root,
      contents: `
        export { growMctsTree, MCTS_TUNING_DEFAULTS } from './packages/core/src/ai/mcts'
        export { boardCells, boardsOf } from './apps/web/src/lib/decide'
        export { Session, WorkerAIHost, createRng } from './packages/core/src/index'
        export { standardRule, scoringRule, conquestRule, RULES } from './packages/core/src/rules'
        export { BUILTIN_PRESETS } from './packages/core/src/presets'
      `,
    },
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  return import('data:text/javascript;base64,' + source);
}

export function advance(b, rule, settings, steps, seed) {
  const grid = rule.grid(settings);
  const rng = b.createRng(seed);
  let state = rule.create(settings);
  for (let i = 0; i < steps; i++) {
    const legal = rule.legal(state, grid);
    if (!legal.length) break;
    state = rule.apply(state, grid, legal[rng.int(legal.length)]);
  }
  return state;
}
