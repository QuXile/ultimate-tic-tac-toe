import type { Model } from './catalog';
export { isLocalModel, listLocalModels, removeLocalModel } from './local-db';

export async function importLocalModels(files: FileList | readonly File[], presetId = 'standard-default') {
  const worker = new Worker(new URL('../src/workers/import-model.worker.ts', import.meta.url), {
    type: 'module', name: 'uttt-import-model',
  });
  return new Promise<Model[]>((resolve, reject) => {
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.models);
    worker.onerror = () => reject(new Error('本地模型导入失败。'));
    worker.postMessage({ files: Array.from(files), presetId });
  }).finally(() => worker.terminate());
}
