import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { searchDefines } from '@uttt/core/wasm';
import { define as modelDefines, modelAssets, modelDir } from './models/build.ts';
import { isolationHeaders } from './lan/headers.ts';
import { runtimeDir } from './models/assets.ts';

const define = { ...modelDefines, ...searchDefines };

// 搜索线程从同一个入口启动，服务与规则需一起打进可由 Node 加载的模块。
async function bundle(entry: 'middleware' | 'server') {
  const outfile = resolve('build/lan', entry + '.js');
  await build({
    entryPoints: [`lan/${entry}.ts`], bundle: true, platform: 'node', format: 'esm', outfile,
    define: {
      ...define,
      __MODEL_PATH__: JSON.stringify(entry === 'server' ? 'dist/models' : modelDir ?? ''),
      __ORT_PATH__: JSON.stringify(entry === 'server' ? 'dist/models' : runtimeDir),
    },
    banner: { js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);' },
  });
  return pathToFileURL(outfile).href;
}

const rooms: Plugin = {
  name: 'uttt-rooms',
  apply: 'serve',
  async configureServer(server) {
    const url = await bundle('middleware');
    const { createRooms } = await import(url) as typeof import('./lan/middleware');
    const service = createRooms(server.httpServer);
    server.middlewares.use(service.path, service.handle);
    server.httpServer?.once('close', service.dispose);
  },
  transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'uttt-lan', content: '1' }, injectTo: 'head' }],
};

export default defineConfig(({ mode, command }) => ({
  base: './',
  define,
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.txt' } },
  plugins: [svelte(), rooms, modelAssets(command === 'serve'), mode === 'lan' && {
    name: 'uttt-lan',
    async buildStart() { await bundle('server'); },
  }],
  optimizeDeps: { exclude: ['@uttt/core'] },
  preview: { headers: isolationHeaders },
  server: {
    headers: isolationHeaders,
    fs: { allow: ['../..'] },
    watch: { ignored: ['**/.*.tmpdir/**', '**/*.tmp'] },
  },
  worker: { format: 'es' },
}));
