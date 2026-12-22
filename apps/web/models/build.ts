import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import type { Model } from './catalog';
import { modelFiles, serveModel } from './assets.ts';

export const modelDir = process.env['UTTT_MODELS_DIR'];

function manifest(dir: string): Model[] {
  const { graph, models } = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
  if (graph !== 1 || !Array.isArray(models) || !models.length) throw new Error('模型清单格式无效。');
  const seen = new Set<string>();
  const valid = (id: unknown) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
  return models.map(({ id, name, heads = 'dual', verified = [], experimental = [] }: Model) => {
    if (heads !== 'value' && heads !== 'dual') throw new Error(`模型「${id}」的 heads 仅支持 value 或 dual。`);
    if (!valid(id) || seen.has(id) || typeof name !== 'string' || !name.trim() ||
        !Array.isArray(verified) || !verified.every(valid) ||
        !Array.isArray(experimental) || !experimental.every(valid) ||
        !(verified.length + experimental.length)) throw new Error(`请检查模型「${id}」的标识、名称和适用规则。`);
    seen.add(id);
    return { id, name: name.trim(), heads, verified, experimental };
  });
}

const models = modelDir ? manifest(modelDir) : [];
export const define = { __UTTT_MODELS__: JSON.stringify(models) };

export function modelAssets(dev: boolean): Plugin | false {
  if (!modelDir) return false;
  const files = modelFiles(models, modelDir);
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
        if (path && req.method === 'GET') serveModel(path, res);
        else next();
      });
    },
  };
}
