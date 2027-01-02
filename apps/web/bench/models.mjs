import { once } from 'node:events';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { json } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { modelSource } from './engine.mjs';
import { compare } from './compare.mjs';
import { searchDefines } from '@uttt/core/wasm';

if (!process.argv[2]) throw Error('请指定模型评估输出目录，例如 pnpm bench:model data/standard/models/candidate-001');
const all = process.argv[2] === '--builtin';
const dir = all ? resolve(import.meta.dirname, '../models/builtin') : resolve(process.argv[2]);
const output = process.argv[3] && resolve(process.argv[3], 'report.json');
const { asset, entry, builtin, layout, dir: modelRoot } = all ? { builtin: true, dir } : modelSource(dir);
process.chdir(resolve(import.meta.dirname, '..'));
process.env.UTTT_MODELS_DIR = modelRoot;
const { modelDir, define } = await import('../models/build.ts');
const { modelDefines, modelFiles, runtimeDir, serveModel } = await import('../models/assets.ts');
const models = JSON.parse(define.__UTTT_MODELS__).filter(m => all || !builtin || m.asset === asset.id);
if (!all && (models.length !== 1 || models[0].id !== entry.id)) throw Error('测速目录应只包含当前导出的模型');
const files = modelFiles(models, modelDir);
const model = models[0].id;
const selected = all ? define : modelDefines(models, { [model]: layout });
function testCases() {
  if (all) return { seed: 246, steps: [1, 12, 24, 36], tolerance: 1e-4 };
  const own = resolve(dir, 'parity.json');
  const path = !existsSync(own) && asset.config.checkpoint ? resolve(dir, '../../..', asset.config.checkpoint, 'parity.json') : own;
  const rows = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(rows) || !rows.length || rows.length % 2) throw Error('对照文件需要成对的原局与对称局面');
  return rows;
}
const cases = testCases();

async function bundle(platform, entry) {
  const contents = (all ? 'import { collect } from "./parity.mjs";\n' : 'import { measure } from "./measure.mjs";\n') + entry;
  return (await build({
    stdin: { contents, resolveDir: import.meta.dirname }, platform, bundle: true, write: false,
    format: 'esm', minify: true, define: { ...searchDefines, ...selected, 'import.meta.env.DEV': 'false' },
  })).outputFiles[0].text;
}

const source = await bundle('node', `
  import { readFile } from 'node:fs/promises';
  import { resolve } from 'node:path';
  import { pathToFileURL } from 'node:url';
  import { parentPort, workerData } from 'node:worker_threads';
  import { modelLoader } from '../models/loader';
  const { runtimeDir, modelDir, model, cases } = workerData;
  const runtime = pathToFileURL(resolve(runtimeDir, 'ort.wasm.min.mjs'));
  const read = id => readFile(resolve(modelDir, id + '.onnx'));
  const load = modelLoader(runtime, read);
  parentPort.postMessage(await ${all ? 'collect(load, cases, { runtime, read })' : 'measure(load, model, cases)'});
`);
const worker = new Worker(new URL('data:text/javascript;base64,' + Buffer.from(source).toString('base64')), {
  workerData: { runtimeDir, modelDir, model, cases },
});
const [room] = await once(worker, 'message');
await worker.terminate();
if (!all) console.log('房间线程', room);

const web = await bundle('browser', `
  import { loadModel } from '../src/workers/models';
  const { model, cases } = await (await fetch('/positions')).json();
  try { postMessage(await ${all ? 'collect(loadModel, cases)' : 'measure(loadModel, model, cases)'}); }
  catch (error) { postMessage({ error: String(error) }); }
`);
const page = `<!doctype html><meta charset="utf-8"><title>UTTT</title><link rel="icon" href="data:,"><body>正在测速…
<script>
  const worker = new Worker('/assets/worker.js', {type:'module'});
  worker.onerror = event => report({error: event.message || '网页线程启动失败'});
  worker.onmessage = ({ data }) => report(data);
  async function report(data) {
    document.body.textContent = data.error || (${all} ? '网页线程完成，请在终端查看对照结果。' : JSON.stringify(data));
    await fetch('/report', { method:'POST', body:JSON.stringify(data) });
  };
</script>`;
const server = createServer(async (req, res) => {
  const file = files.get(req.url.replace(/^\/models\//, ''));
  if (file) return serveModel(file, res);
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
  if (req.url === '/positions') return res.end(JSON.stringify({ model, cases }));
  if (req.url === '/assets/worker.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(web);
  if (req.url === '/report' && req.method === 'POST' && req.headers.origin === origin) {
    const browser = await json(req);
    clearTimeout(timeout);
    res.end(stop);
    if (browser.error) throw Error(browser.error);
    if (all) {
      const layouts = JSON.parse(readFileSync(resolve(dir, 'layout.json'), 'utf8'));
      const rows = compare(room, browser, models, layouts);
      const failed = rows.filter(r => Math.max(r.room, r.browser, r.between, r.symmetry) > cases.tolerance);
      const report = { cases, node: process.version, userAgent: req.headers['user-agent'], models: rows, failed: failed.map(r => r.id) };
      console.log(JSON.stringify(report));
      if (failed.length) process.exitCode = 1;
      else if (output) writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
      return;
    }
    console.log('网页线程', browser);
    const report = { model, builtin, sha256: asset.result.sha256, bytes: statSync(files.get(model + '.onnx')).size, node: process.version,
      userAgent: req.headers['user-agent'], room, browser };
    console.log(JSON.stringify(report));
    const mismatch = p => Math.max(p.originalMax, p.rotatedMax, p.d4Difference) > 1e-4;
    if ([room, browser].some(r => r.backend !== (layout?.kernel ?? 'onnxruntime-web'))) {
      console.error('推理内核与评测配置不一致');
      process.exitCode = 1;
    } else if ([room, browser].some(({ parity: p }) => mismatch(p) || p.policy && mismatch(p.policy))) {
      process.exitCode = 1;
    } else if (output) writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  } else res.writeHead(404).end();
});
function stop() {
  server.close();
  server.closeAllConnections();
}
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
console.log('在浏览器中打开', origin);
const timeout = setTimeout(() => { stop(); process.exitCode = 1; }, 180000).unref();
