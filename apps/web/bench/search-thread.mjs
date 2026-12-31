import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, Worker, workerData } from 'node:worker_threads';

if (parentPort) {
  const { runSearchWorker, modelLoader } = await import(workerData.url);
  const load = modelLoader(pathToFileURL(resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs')),
    id => readFile(resolve(workerData.modelDir, id + '.onnx')));
  runSearchWorker({
    postMessage: message => parentPort.postMessage(message),
    addEventListener: (_, listen) => parentPort.on('message', data => listen({ data })),
  }, async (...args) => {
    const predict = await load(...args);
    if (workerData.kernel !== undefined && (predict.kernel ?? null) !== workerData.kernel)
      throw Error('分析线程的推理内核与评测配置不一致');
    return predict;
  });
}

export function searchThread(url, modelDir, beforeSend, onStop, kernel) {
  const thread = new Worker(new URL(import.meta.url), { workerData: { url, modelDir, kernel }, execArgv: [] });
  return {
    send(message) {
      beforeSend?.(message.request);
      thread.postMessage(message);
    },
    listen({ onMessage, onError }) {
      thread.on('message', onMessage).on('error', onError);
      return () => thread.off('message', onMessage).off('error', onError);
    },
    terminate() { const done = thread.terminate(); onStop?.(done); },
  };
}
