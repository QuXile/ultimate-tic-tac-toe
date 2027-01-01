import { compile } from '../../engine';
import { GRAPH_WIDTH, type Predictor } from './graph';

declare const __UTTT_INFERENCE__: string;
interface Inference {
  memory: WebAssembly.Memory;
  weights(): number;
  pack(kind: number): void;
  links(): number;
  features(): number;
  infer(nodes: number, edges: number, value: number, policy: number, legalOnly: number): number;
}

interface Layout {
  kernel: string;
  check: number;
  value: number;
  policy: number;
  ranges: number[][];
}

let module: WebAssembly.Module | undefined;

// 索引只描述内置 ONNX 中各组权重的字节范围与矩阵方向。更换文件后自动交给 ONNX Runtime。
export function builtinPredictor(bytes: Uint8Array, layout: Layout, dual: boolean): Predictor | undefined {
  let check = 0;
  for (let i = 0; i < bytes.length; i++) check = (Math.imul(31, check) + bytes[i]!) >>> 0;
  const kind = ['graph', 'local-full', 'local-light', 'standard-full', 'standard-light', 'cross-full', 'lead-full'].indexOf(layout.kernel);
  if (kind < 0 || layout.check !== check || !!layout.policy !== dual) return;
  if (!module) {
    try { module = compile(__UTTT_INFERENCE__); }
    catch { return; }
  }
  const engine = new WebAssembly.Instance(module).exports as unknown as Inference;
  const memory = engine.memory.buffer;
  const length = layout.ranges.reduce((n, r) => n + r[1]! * (r[2] ?? 1), 0);
  const weights = new Float32Array(memory, engine.weights(), length);
  const raw = new Uint8Array(memory, weights.byteOffset, weights.byteLength);
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  for (const [start, rows, cols] of layout.ranges) {
    if (start === undefined || rows === undefined) return;
    const end = start + rows * (cols ?? 1) * 4;
    if (start < 0 || end > bytes.byteLength) return;
    if (cols) {
      // ONNX 中的浮点数可能不对齐，转置时直接读，其他矩阵整块复制到 Wasm。
      for (let j = 0; j < cols; ++j) for (let i = 0; i < rows; ++i)
        weights[at++] = data.getFloat32(start + 4*(i*cols + j), true);
    } else {
      raw.set(bytes.subarray(start, end), at * 4);
      at += rows;
    }
  }
  engine.pack(kind);
  const input = new Float32Array(memory, engine.features(), 315 * GRAPH_WIDTH);
  const links = new Int32Array(memory, engine.links(), 1686 * 3);
  let topology: Int32Array | undefined;
  const predict: Predictor = async ({ nodes, edges, cells }, output) => {
    const n = nodes.length / GRAPH_WIDTH, e = edges.length / 3;
    const standard = n === 171 && e === 822;
    const points = n === 163 && e === 774;
    const supported = kind === 0 ? standard || points : layout.kernel === 'cross-full' ? n === 315 && e === 1686 :
      layout.kernel.startsWith('local-') ? points : standard;
    if (cells.length !== 81 || !supported) {
      throw new Error('内置模型不支持此棋盘。');
    }
    input.set(nodes);
    if (topology !== edges) {
      links.set(edges);
      topology = edges;
    }
    const policy = output === 'value' ? 0 : layout.policy;
    const result = new Float32Array(memory, engine.infer(n, e, layout.value, policy, +!!output), 84);
    const wdl = result.slice(0, 3);
    return policy ? { wdl, policy: result.slice(3) } : { wdl };
  };
  return Object.assign(predict, { kernel: layout.kernel });
}
