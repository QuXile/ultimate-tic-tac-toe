import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { modelFiles, serveModel } from './assets.ts';
import { parseManifest } from './manifest.ts';

const builtin = resolve(import.meta.dirname, 'builtin');
export const modelDir = process.env['UTTT_MODELS_DIR'] ?? builtin;

const models = modelDir ? parseManifest(readFileSync(resolve(modelDir, 'manifest.json'), 'utf8'), modelDir === builtin)
  .map(m => {
    const file = resolve(modelDir, m.id + '.onnx');
    if (modelDir === builtin && m.sha256 !== createHash('sha256').update(readFileSync(file)).digest('hex'))
      throw Error('内置模型与发布清单不一致 ' + m.id);
    return { ...m, bytes: statSync(file).size };
  }) : [];
export const define = { __UTTT_MODELS__: JSON.stringify(models) };

export function modelAssets(dev: boolean): Plugin {
  const files = modelFiles(models, modelDir || builtin);
  return {
    name: 'uttt-models',
    buildStart() {
      if (!dev) for (const [file, path] of files) {
        this.emitFile({ type: 'asset', fileName: 'models/' + file, source: readFileSync(path) });
      }
    },
    configureServer(server) {
      server.middlewares.use('/models', (req, res, next) => {
        const path = files.get(req.url?.split('?')[0]?.slice(1) ?? '');
        if (path && (req.method === 'GET' || req.method === 'HEAD')) serveModel(path, res);
        else next();
      });
    },
  };
}
