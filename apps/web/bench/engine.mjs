import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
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
  let layout;
  if (current || asset.result.layoutSha256) {
    const index = readFileSync(resolve(current ? packaged : path, 'layout.json'));
    if (!current && createHash('sha256').update(index).digest('hex') !== asset.result.layoutSha256)
      throw Error('权重索引与导出记录不符');
    layout = JSON.parse(index)[entry.id];
    if (!current && !layout) throw Error('候选模型缺少权重索引');
  }
  return { asset, dir, entry, layout, builtin: !!current };
}

// 评测只替换这次参与对照的索引。不会将候选权重或索引写入游戏。
export function benchmarkLayouts(layouts) {
  return [{
    name: 'benchmark-layouts',
    setup(build) {
      build.onLoad({ filter: /[\\/]models[\\/]builtin[\\/]layout\.json$/ },
        () => ({ contents: JSON.stringify(layouts), loader: 'json' }));
    },
  }];
}

export async function load(path = '.', probes = '', define = {}, plugins) {
  return import(await bundleUrl(path, probes, define, plugins));
}

export async function bundleUrl(path, probes, define, plugins) {
  const root = resolve(path);
  const { searchDefines } = await import(pathToFileURL(resolve(root, 'packages/core/native/bundle.js')));
  const bundle = await build({
    plugins,
    bundle: true, write: false, format: 'esm', platform: 'node',
    define: { ...searchDefines, ...define },
    alias: {
      '@uttt/core/graph.json': resolve(root, 'packages/core/training/graph.json'),
      '@uttt/core': resolve(root, 'packages/core/src/index.ts'),
    },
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
  return 'data:text/javascript;base64,' + source;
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
