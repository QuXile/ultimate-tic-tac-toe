import type { InferenceSession, Tensor } from 'onnxruntime-web';
import layouts from './builtin/layout.json';
import { builtinPredictor, resolveModel, GRAPH_WIDTH, type ModelLoader, type Predictor } from '@uttt/core';
import { modelIssue, modelsFor, type Model, type ModelHeads } from './catalog';

type Runtime = typeof import('onnxruntime-web');

export function matchesGraph({ inputNames, outputNames }: Pick<InferenceSession, 'inputNames' | 'outputNames'>, heads: ModelHeads) {
  const dual = heads === 'dual';
  return inputNames.includes('nodes') && inputNames.includes('edges') &&
    (inputNames.length === 2 ? !dual : inputNames.length === 3 && inputNames.includes('cells')) &&
    outputNames.includes('wdl') && (dual ? outputNames.length === 2 && outputNames.includes('policy') : outputNames.length === 1);
}

function predictor(ort: Runtime, session: InferenceSession, heads: ModelHeads): Predictor {
  const withCells = session.inputNames.includes('cells');
  return async ({ nodes, edges, cells }) => {
    const feeds: Record<string, Tensor> = {
      nodes: new ort.Tensor('float32', nodes, [nodes.length / GRAPH_WIDTH, GRAPH_WIDTH]),
      edges: new ort.Tensor('int32', edges, [edges.length / 3, 3]),
    };
    if (withCells) feeds['cells'] = new ort.Tensor('int32', cells, [cells.length]);
    const outputs = await session.run(feeds).catch(() => { throw new Error('模型分析失败，请检查模型与棋盘尺寸。'); });
    const output = (name: string, size: number) => {
      const t = outputs[name];
      if (t?.type !== 'float32' || t.dims.length !== 1 || t.dims[0] !== size) {
        throw new Error('模型输出格式不匹配，请更换模型。');
      }
      return t.data as Float32Array;
    };
    const wdl = output('wdl', 3);
    return heads === 'value' ? { wdl } : { wdl, policy: output('policy', cells.length) };
  };
}

export async function openModel(runtime: URL, bytes: Uint8Array | Promise<Uint8Array>, name: string, expected?: ModelHeads) {
  let ort: Runtime, session: InferenceSession;
  try {
    const [api, data] = await Promise.all([import(/* @vite-ignore */ runtime.href), bytes]);
    ort = api;
    ort.env.wasm.numThreads = 1;
    session = await ort.InferenceSession.create(data, { executionProviders: ['wasm'] });
  } catch (error) {
    console.error(error);
    throw new Error(`无法加载模型「${name}」，请检查文件是否为完整的 ONNX 模型。`);
  }
  const heads = expected ?? (session.outputNames.includes('policy') ? 'dual' : 'value');
  if (!matchesGraph(session, heads)) {
    await session.release();
    throw new Error(`模型「${name}」的输入或输出与图接口不符，请检查模型文件和模型类型。`);
  }
  return { session, heads, predict: predictor(ort, session, heads) };
}

type LocalReader = (id: string) => Promise<{ model: Model; file: Blob } | undefined>;

export function modelLoader(runtime: URL, read: (id: string) => Promise<Uint8Array>, local?: LocalReader): ModelLoader {
  // 搜索和复盘反复切换模型时保留最近两份。
  const sessions = new Map<string, { session?: InferenceSession; predict: Predictor }>();
  return async (id, _rule, settings) => {
    const record = local && await local(id);
    const list = modelsFor(settings, record && [record.model]);
    const model = resolveModel(list, id);
    if (!model) throw new Error(modelIssue(id, list) + '。');
    id = model.id;
    const active = sessions.get(id);
    if (active) {
      sessions.delete(id);
      sessions.set(id, active);
      return active.predict;
    }
    if (sessions.size === 2) {
      const [old, entry] = sessions.entries().next().value!;
      sessions.delete(old);
      await entry.session?.release();
    }
    const bytes = record ? new Uint8Array(await record.file.arrayBuffer()) : await read(id);
    const layout = layouts[id as keyof typeof layouts];
    const predict = !record && layout && builtinPredictor(bytes, layout, model.heads === 'dual');
    const entry = predict ? { predict } : await openModel(runtime, bytes, model.name, model.heads);
    sessions.set(id, entry);
    return entry.predict;
  };
}
