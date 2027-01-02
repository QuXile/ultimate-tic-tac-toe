import { createReadStream, stat } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { Model } from './catalog';

export const runtimeDir = resolve('node_modules/onnxruntime-web/dist');

// 构建和离线评测只注入本次清单中模型的加速索引。
export function modelDefines(models: readonly Model[], layouts: Record<string, unknown>) {
  return {
    __UTTT_MODELS__: JSON.stringify(models),
    __UTTT_MODEL_LAYOUTS__: JSON.stringify(Object.fromEntries(models.map(({ id }) => [id, layouts[id]]))),
  };
}

export function modelFiles(models: readonly Model[], source?: string) {
  const files = new Map<string, string>();
  const dir = source ?? 'dist/models';
  for (const { id } of models) files.set(id + '.onnx', resolve(dir, id + '.onnx'));
  for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
    files.set(file, resolve(source ? runtimeDir : dir, file));
  }
  const license = 'ONNX-Runtime-LICENSE.txt';
  files.set(license, resolve(source ? 'models' : dir, license));
  return files;
}

export function serveModel(path: string, res: ServerResponse) {
  const type = path.endsWith('.mjs') ? 'text/javascript' : path.endsWith('.wasm') ? 'application/wasm'
    : path.endsWith('.txt') ? 'text/plain' : 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-cache');
  if (res.req.method === 'HEAD') {
    stat(path, (err, file) => {
      if (err) res.writeHead(404).end();
      else res.writeHead(200, { 'Content-Length': file.size }).end();
    });
    return;
  }
  const stream = createReadStream(path);
  stream.on('error', () => res.headersSent ? res.destroy() : res.writeHead(404).end());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}
