import { compile, REQUEST_WORDS, writePosition, type Position } from '../engine';

declare const __UTTT_RULES__: string;

interface Rules {
  memory: WebAssembly.Memory;
  input(): number;
  output(): number;
  profile(): number;
  kernel(): number;
  mctsFeatures(estimate: number): number;
  proofFeatures(nodes: number): number;
  start(n: number): number;
  legal(): number;
  play(board: number, cell: number): number;
  symmetry(): number;
  images(cols: number, rows: number, board: number, cell: number): number;
  lines(cols: number, rows: number, k: number, flat: number): number;
  connections(): number;
}

function instantiate() {
  const engine = new WebAssembly.Instance(compile(__UTTT_RULES__)).exports as unknown as Rules;
  const memory = engine.memory.buffer;
  return {
    engine,
    input: new Int32Array(memory, engine.input(), REQUEST_WORDS),
    output: new Int32Array(memory, engine.output()),
    state: undefined as Position | undefined,
  };
}

let current: ReturnType<typeof instantiate>;

// 与 native/game.hpp 的 ProofFeature 对应。预览和实际搜索调用同一份规则检查。
export const PROOF_FEATURES = { macro: 1, points: 2, cross: 4, table: 8, bits: 16 } as const;

export function proofFeatures(state: Position, nodes: number) {
  return rulesKernel(state).engine.proofFeatures(nodes);
}

export function initializeRules() {
  rulesKernel();
}

export function rulesKernel(state?: Position) {
  const kernel = current ??= instantiate();
  // 只复用同一个不可变快照。回看、推演或切换房间时按传入局面重载。
  if (state && state !== kernel.state) {
    writePosition(kernel.input, state);
    kernel.state = state;
  }
  return kernel;
}
