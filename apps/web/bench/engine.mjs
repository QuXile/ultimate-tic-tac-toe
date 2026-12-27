import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export function modelSource(path) {
  const read = dir => JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
  const asset = read(path);
  if (asset.task !== 'export' || asset.status !== 'complete') throw Error('需要已完成的导出资产');
  const packaged = resolve(import.meta.dirname, '../models/builtin');
  const current = read(packaged).models.find(m => m.asset === asset.id && m.sha256 === asset.result.sha256);
  const dir = current ? packaged : resolve(path, 'export');
  const entry = current ?? read(dir).models.find(m => m.asset === asset.id || m.id === asset.config.model);
  if (!entry || createHash('sha256').update(readFileSync(resolve(dir, entry.id + '.onnx'))).digest('hex') !== asset.result.sha256)
    throw Error('模型文件与导出记录不符');
  return { asset, dir, entry, builtin: !!current };
}

export async function load(path = '.', probes = '', define = {}) {
  const root = resolve(path);
  const { searchDefines } = await import(pathToFileURL(resolve(root, 'packages/core/native/bundle.js')));
  const bundle = buildSync({
    bundle: true, write: false, format: 'esm', platform: 'node',
    define: { ...searchDefines, ...define },
    alias: { '@uttt/core': resolve(root, 'packages/core/src/index.ts') },
    stdin: {
      resolveDir: root,
      contents: `
        export { Session, WorkerAIHost, createRng, gameRule, presetSettings, searchProfile,
          ANY_OPENING, BUILTIN_PRESETS, MAX_PLAYOUTS, STRONGEST } from '@uttt/core'
        import { enableSearch } from './packages/core/src/ai/wasm';
        enableSearch();
        ${probes}
      `,
    },
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  return import('data:text/javascript;base64,' + source);
}

export function advance(b, rule, settings, steps, seed, onMove) {
  const grid = rule.grid(settings);
  const rng = b.createRng(seed);
  let state = rule.create(settings);
  for (let i = 0; i < steps; i++) {
    const legal = rule.legal(state, grid);
    if (!legal.length) break;
    const move = legal[rng.int(legal.length)];
    state = rule.apply(state, grid, move);
    onMove?.(move);
  }
  return state;
}
