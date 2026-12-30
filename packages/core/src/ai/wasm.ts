import { interval, drawLengths } from '../distance';
import { MAX_MOVES } from '../grid/marks';
import { compile, moveOf, outcomes, REQUEST_WORDS, writePosition, Field, type Position } from '../engine';
import type { ProofGoal, ProofSeed } from '../review';
import type { Rng } from '../types';
import { randomUint32 } from '../rng';
import { commonRules } from '../mechanics/moves';
import { nativeStrategy, resolveStrategy, searchProfile } from './strategy';
import { searchControl } from './util';

declare const __UTTT_SEARCH__: string;

interface Engine {
  memory: WebAssembly.Memory;
  input(): number;
  output(): number;
  setup(): void;
  search(exploration: number, batch: number, temperature: number, timed: number, path: number): number;
  analyze(goal: number, reuse: number, id: number, low: number, high: number, least: number, most: number): number;
  frontier(): number;
  distances(): number;
  neuralSteps(): void;
  evaluate(): number;
  candidates(neuralSearch: number, prior: number): number;
  neuralStart(seed: number, path: number, exploration: number, limit: number): number;
  neuralRemap(): number;
  neuralMoves(): number;
  neuralPolicy(): number;
  neuralVisit(count: number, hasPrior: number, value: number, draw: number, c: number, more: number, evaluate: number): number;
  neuralFinish(temperature: number): number;
  neuralRead(): number;
}

// 与 native/search.hpp 的 Reply 一一对应。两种编译目标共用同一份读取逻辑。
export const enum Reply { Visits, Nodes, Seed, Proof, X, O, Draws, Plies, High, TimedOut, Count, Kernel, Pick, Selected, Reused, Header }
export const REPLY_WORDS = Reply.Header + 4 * MAX_MOVES;
let binary: string;
let compiled: WebAssembly.Module | undefined;
let current: Engine | undefined;
let deadline = 0;
let clock: () => number;
export const now = () => performance.now();

export function enableSearch() {
  binary = __UTTT_SEARCH__;
}

function kernel() {
  if (current) return current;
  if (!binary) throw new Error('请在搜索线程中运行 AI。');
  const engine = new WebAssembly.Instance(compiled ??= compile(binary), { env: {
    log: Math.log, exp: Math.exp,
    check() {
      // 让 C++ 正常退栈。直接从 Wasm 回调抛出会破坏复用实例的栈指针。
      return Number(searchControl.cancelled || (deadline > 0 && clock() >= deadline));
    },
  } }).exports as unknown as Engine;
  engine.setup();
  return current = engine;
}

// 等待模型推理时，别的异步任务不能覆盖这棵树。结束后只缓存一个空闲实例。
export async function withSearchEngine<T>(run: (engine: Engine) => Promise<T>) {
  const engine = kernel();
  current = undefined;
  try { return await run(engine); }
  finally { current ??= engine; }
}

// 每个搜索实例只有一块树存储。仅同一座位、同一配置的真实续局可沿用，评估始终独立。
interface Root {
  key: object;
  job: SearchJob | 'puct';
  position: Position;
  states?: Position[];
  strategy?: unknown;
}
const roots = new WeakMap<Engine, Root>();

export function continuation(engine: Engine, s: Position, job: Root['job'], key?: object, states?: Position[], strategy?: unknown) {
  const old = roots.get(engine);
  if (!key) { roots.delete(engine); return 0; }
  roots.set(engine, { key, job, position: s, states, strategy });
  if (!old || old.key !== key || old.job !== job || old.strategy !== strategy) return 0;
  let prev = old.position;
  if (s.ply !== prev.ply + 2 || s.current !== prev.current || prev.cells.length !== s.cells.length) return 0;
  let path = 0;
  for (let i = 0; i < 2; ++i) {
    const m = s.cells.findIndex((v, j) => !prev.cells[j] && v === prev.current + 1);
    if (m < 0 || commonRules.outcome(prev)) return 0;
    const { grid } = prev;
    const move = moveOf(m, grid.cells);
    if (!commonRules.legal(prev, grid).includes(move)) return 0;
    prev = commonRules.apply(prev, grid, move);
    path |= (m + 1) << (i * 10);
  }
  if (JSON.stringify(prev) !== JSON.stringify(s)) return 0;
  if (states && old.states) states.push(...old.states);
  return path;
}

export function searchMemory() {
  return kernel().memory.buffer.byteLength;
}

function prepare(s: Position, engine = kernel()) {
  writePosition(new Int32Array(engine.memory.buffer, engine.input(), REQUEST_WORDS), s);
  return engine;
}

export function evaluateLeaf(s: Position) {
  return prepare(s).evaluate();
}

export function neuralCandidates(engine: Engine, s: Position, prior: boolean) {
  return prepare(s, engine).candidates(1, +prior);
}

export function tacticalMoves(s: Position) {
  const engine = prepare(s);
  const n = engine.candidates(0, 0);
  const moves = new Int32Array(engine.memory.buffer, engine.neuralMoves(), n);
  return Array.from(moves, m => moveOf(m, s.grid.cells));
}

const jobs = { minimax: 0, mcts: 1, policy: 2, estimate: 3, random: 4, label: 5 };
type SearchJob = keyof typeof jobs;

export function writeSearch(input: Int32Array, s: Position, job: SearchJob, work: number, seed: number, cap = 0, strategy: unknown = 'auto') {
  writePosition(input, s);
  input[Field.Job] = jobs[job];
  input[Field.Work] = work;
  input[Field.Seed] = seed;
  input[Field.Cap] = cap;
  const key = resolveStrategy(searchProfile(s), job === 'minimax' ? 'minimax' : 'mcts', strategy, job === 'estimate' ? 'rating' : 'seat');
  if (!key) throw Error('当前规则没有匹配的搜索策略，请在 AI 设置中选择适用的策略。');
  input[Field.Strategy] = nativeStrategy(key);
}

export function search(s: Position, job: SearchJob, work: number, rng: Rng | undefined,
  temperature: number, exploration: number, limit: number, time = now, cap = 0, cache?: object, strategy?: unknown) {
  searchControl.check();
  const engine = kernel();
  const input = new Int32Array(engine.memory.buffer, engine.input(), REQUEST_WORDS);
  const seed = rng ? rng.snapshot?.() ?? rng.int(2 ** 32) : randomUint32();
  writeSearch(input, s, job, work, seed, cap, strategy);
  clock = time;
  deadline = limit;
  const batch = limit ? (limit - time() < 20 ? 16 : 256) : searchControl.stop ? 2048 : 0;
  const path = continuation(engine, s, job, cache, undefined, strategy);
  const status = engine.search(exploration, batch, temperature, +!!limit, path);
  searchControl.check();
  if (status < 0) throw new Error('无合法走法，无法搜索。');
  if (!status) throw new Error('搜索内存不足，请降低搜索上限。');
  const data = new Int32Array(engine.memory.buffer, engine.output(), REPLY_WORDS);
  rng?.restore?.(data[Reply.Seed]! >>> 0);
  return data;
}

const stepWords = 3 + Math.ceil(MAX_MOVES / 32);

export function readDistance(engine: Engine, index = 0) {
  const view = new Uint32Array(engine.memory.buffer, engine.distances() + index * stepWords * 4, stepWords);
  if (view[0] || view[1]) return interval(view[0]!, view[1]!);
  const lengths: number[] = [];
  for (let i = 3; i < view.length; i++) {
    for (let bits = view[i]!; bits; bits &= bits - 1) lengths.push(32 * (i - 2) - Math.clz32(bits & -bits));
  }
  return drawLengths(lengths, !!view[2]);
}

// 置换表只在同一实例、同一套生效规则下复用。每个表项还要逐格核对局面。
let tableRules = '';
let tableEngine: Engine | undefined;

export function reviewSearch(s: Position, work: number, limit: number, goal: ProofGoal, seed?: ProofSeed, reuse = false) {
  searchControl.check();
  const engine = kernel();
  roots.delete(engine);
  const input = new Int32Array(engine.memory.buffer, engine.input(), REQUEST_WORDS);
  writePosition(input, s);
  const rules = reuse || seed ? input.subarray(0, Field.Ply).join() + '/' + s.routes.join() : '';
  const warm = !!rules && tableRules === rules && tableEngine === engine;
  tableRules = rules;
  tableEngine = rules ? engine : undefined;
  if (seed) {
    if (seed.trail) new Uint8Array(engine.memory.buffer, engine.frontier(), seed.trail.length).set(seed.trail);
    else new Int32Array(engine.memory.buffer, engine.frontier(), 2).fill(0);
  }
  input[Field.Work] = work;
  clock = now;
  deadline = limit;
  const d = seed?.steps;
  const span = typeof d === 'object' && 'lower' in d ? d : undefined;
  const status = engine.analyze(goal === 'full' ? 2 : goal === 'steps' ? 1 : 0, +warm,
    seed?.id ?? -1, 2 * (seed?.low ?? 0) - 1, 2 * (seed?.high ?? 1) - 1, span?.lower ?? 0, span?.upper ?? 0);
  searchControl.check();
  if (status < 0) throw Error('当前局面无法分析。');
  if (!status) throw Error('分析内存不足，请调低计算上限。');
  const data = new Int32Array(engine.memory.buffer, engine.output(), REPLY_WORDS);
  const size = data[Reply.Reused]!;
  const trail = size ? new Uint8Array(engine.memory.buffer, engine.frontier(), size).slice() : undefined;
  return { data, engine, trail };
}

export function readChoices(data: Int32Array, n: number) {
  const scale = data[Reply.Kernel] === 0 ? 2 : 256;
  const children = [];
  for (let i = 0; i < data[Reply.Count]!; ++i) {
    const j = Reply.Header + 4 * i;
    children.push({ move: moveOf(data[j]!, n), visits: data[j + 1]!, value: data[j + 2]! / scale,
      outcome: outcomes[data[j + 3]!] ?? undefined });
  }
  return children;
}
