import type { InferenceSession, Tensor } from 'onnxruntime-web';
import { GRAPH_WIDTH, type ModelLoader, type Predictor } from '@uttt/core';
import { modelIssue, modelsFor, type ModelHeads } from './catalog';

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

export function modelLoader(runtime: URL, read: (id: string) => Promise<Uint8Array>): ModelLoader {
  // 同一线程轮流为两方落子，两个模型对弈时避免逐手重载。
  const sessions = new Map<string, { session: InferenceSession; predict: Predictor }>();
  return async (id, rule, settings) => {
    const list = modelsFor(rule.meta.id, settings);
    const model = list.available.find(m => m.id === id);
    if (!model) throw new Error(modelIssue(id, list) + '。');
    const active = sessions.get(id);
    if (active) {
      sessions.delete(id);
      sessions.set(id, active);
      return active.predict;
    }
    let ort: Runtime, session: InferenceSession;
    try {
      if (sessions.size === 2) {
        const [old, entry] = sessions.entries().next().value!;
        sessions.delete(old);
        await entry.session.release();
      }
      ort = await import(/* @vite-ignore */ runtime.href);
      ort.env.wasm.numThreads = 1;
      session = await ort.InferenceSession.create(await read(id), { executionProviders: ['wasm'] });
    } catch (error) {
      console.error(error);
      throw new Error(`无法加载模型「${id}」，请重试或更换模型。`);
    }
    if (!matchesGraph(session, model.heads)) {
      await session.release();
      throw new Error(`模型「${id}」的输入或输出与清单不符，请检查模型文件和模型类型。`);
    }
    const predict = predictor(ort, session, model.heads);
    sessions.set(id, { session, predict });
    return predict;
  };
}
