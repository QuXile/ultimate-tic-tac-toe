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

// 复查、换边对弈会重复访问同一局面。只共享同一内置模型、同一图拓扑的合法着输出。
function routeCache() {
  // 与 inference.cpp 的指引网络输入一致。每宫九格各三位，再加宫的五位，占一个字。
  // 全局特征取第 13、34 到 38 列。哈希只选槽，命中还要核对整个键。
  // 只收录最多九个合法着的局面，两路共 434 KiB。自由选宫时可直接回到推理。
  const size = 4096, key = new Uint32Array(15);
  const cells = new Uint8Array(9);
  const stride = key.length + 3 + cells.length;
  const entries = new Uint32Array(size * stride);
  const results = new Float32Array(entries.buffer);
  const older = new Uint8Array(size / 2);
  function matches(at: number) {
    for (let j = 0; j < key.length; ++j) if (key[j] !== entries[at + j]) return false;
    return true;
  }
  const sparse = new Float32Array(84);
  return (nodes: Float32Array, run: () => Float32Array) => {
    const raw = new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.length);
    let at = 8, hash = 0, count = 0;
    for (let b = 0; b < 9; ++b) {
      let word = 0;
      for (let i = 9*b; i < 9*b+9; ++i, at += GRAPH_WIDTH) {
        if (nodes[at + 2]) {
          if (count === cells.length) return run();
          cells[count++] = i;
        }
        for (let j = at; j < at + 3; ++j) {
          const bit = raw[j]!;
          if (bit !== 0 && bit !== 0x3f800000) return run();
          word = (word << 1) | Number(bit !== 0);
        }
      }
      const board = (81 + b) * GRAPH_WIDTH + 8;
      for (let j = board; j < board + 5; ++j) {
        const bit = raw[j]!;
        if (bit !== 0 && bit !== 0x3f800000) return run();
        word = (word << 1) | Number(bit !== 0);
      }
      key[b] = word;
      hash = Math.imul(hash ^ word, 16777619);
    }
    const first = raw[raw.length - 27]!;
    if (first !== 0 && first !== 0x3f800000) return run();
    key[9] = first | 1; // 最低位置 1，空槽的全零键不会命中。
    key.set(raw.subarray(-6, -1), 10);
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    const set = (hash ^ (hash >>> 16)) & (size / 2 - 1);
    const base = set * stride * 2;
    const hit = matches(base) ? 0 : matches(base + stride) ? 1 : -1;
    const half = hit < 0 ? older[set]! : hit;
    older[set] = 1 - half;
    const slot = base + half * stride;
    const start = slot + key.length;
    if (hit < 0) {
      const row = run();
      entries.set(key, slot);
      results.set(row.subarray(0, 3), start);
      for (let j = 0; j < count; ++j) results[start + 3 + j] = row[3 + cells[j]!]!;
      return row;
    }
    sparse.fill(0);
    sparse.set(results.subarray(start, start + 3));
    for (let j = 0; j < count; ++j) sparse[3 + cells[j]!] = results[start + 3 + j]!;
    return sparse;
  };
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
  let cache: ReturnType<typeof routeCache> | undefined;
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
    if (topology !== edges) {
      if (cache && (topology?.length !== edges.length || edges.some((v, i) => links[i] !== v))) cache = undefined;
      links.set(edges);
      topology = edges;
    }
    const policy = output === 'value' ? 0 : layout.policy;
    const run = () => {
      input.set(nodes);
      return new Float32Array(memory, engine.infer(n, e, layout.value, policy, +!!output), 84);
    };
    const result = kind && dual && output === 'legal' ? (cache ??= routeCache())(nodes, run) : run();
    const wdl = result.slice(0, 3);
    return policy ? { wdl, policy: result.slice(3) } : { wdl };
  };
  return Object.assign(predict, { kernel: layout.kernel });
}
