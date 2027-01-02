import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { modelDefines, modelFiles, serveModel } from './assets.ts';
import { parseManifest } from './manifest.ts';
import archive from './builtin/archive.json' with { type: 'json' };
import layouts from './builtin/layout.json' with { type: 'json' };

const builtin = resolve(import.meta.dirname, 'builtin');
export const modelDir = process.env['UTTT_MODELS_DIR'] ?? builtin;

const history = new Map(archive.models.map(m => [m.asset, m]));
const models = modelDir ? parseManifest(readFileSync(resolve(modelDir, 'manifest.json'), 'utf8'), modelDir === builtin)
  .map(m => {
    const file = resolve(modelDir, m.id + '.onnx');
    if (modelDir === builtin && m.sha256 !== createHash('sha256').update(readFileSync(file)).digest('hex'))
      throw Error('内置模型与发布清单不一致 ' + m.id);
    const record = m.asset ? history.get(m.asset) : undefined;
    if (record && (record.id !== m.id || record.sha256 !== m.sha256))
      throw Error('归档条目与发布清单不一致 ' + m.id);
    return { ...m, bytes: statSync(file).size, ...(record && {
      archived: true, archiveReason: record.reason, replacement: record.replacement,
    }) };
  }) : [];
export const define = modelDefines(models, layouts);

// 评测保留完整清单。网页和房间的匹配、详情、加速索引与文件共用同一份筛选结果。
const bundled = models.filter(m => !m.archived);
const details = bundled.map(({ id, name, verified, experimental, symmetric, heads, ...info }) =>
  ({ runtime: { id, name, verified, experimental, symmetric, heads }, info }));
export const runtimeDefines = {
  ...modelDefines(details.map(m => m.runtime), layouts),
  __UTTT_MODEL_DETAILS__: JSON.stringify(Object.fromEntries(details.map(m => [m.runtime.id, m.info]))),
};

export function modelAssets(dev: boolean): Plugin {
  const files = modelFiles(bundled, modelDir || builtin);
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
