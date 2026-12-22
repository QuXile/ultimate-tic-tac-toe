import { modelLoader } from '../../models/loader';

const base = new URL(import.meta.env.DEV ? '/models/' : '../models/', self.location.href);
export const loadModel = modelLoader(new URL('ort.wasm.min.mjs', base), async id => {
  const response = await fetch(new URL(id + '.onnx', base));
  if (!response.ok) throw new Error('未找到模型。');
  return new Uint8Array(await response.arrayBuffer());
});
