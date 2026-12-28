import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { constants, cpus, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../native/', import.meta.url));
const headers = readdirSync(dir).filter(f => f.endsWith('.hpp')).sort().map(f => '../native/' + f);
export const nativeFiles = ['native.mjs', '../native/main.cpp', ...headers];

export function preferredBackend() {
  return spawnSync('g++', ['--version'], { windowsHide: true }).status === 0 ? 'native' : 'wasm';
}

export function compile(kind) {
  const windows = process.platform === 'win32';
  const file = { teacher: '../native/main.cpp', solve: 'native/solver.cpp', puct: 'native/selfplay.cpp' }[kind];
  if (!file) throw Error('未知本机程序 ' + kind);
  const flags = ['-O3', '-std=c++17', '-march=native'];
  if (kind !== 'solve') flags.push('-ffp-contract=off', '-fno-math-errno');
  if (kind === 'teacher') flags.push('-fno-tree-vectorize');
  if (kind === 'puct') flags.push('-shared');
  if (windows && kind !== 'teacher') flags.push('-static');
  if (!windows && kind === 'puct') flags.push('-fPIC');

  const hash = createHash('sha256').update(JSON.stringify([flags, process.arch, cpus()[0]?.model]));
  hash.update(execFileSync('g++', ['--version'], { windowsHide: true }));
  const files = [file, ...headers];
  if (kind !== 'teacher') files.push('native/selfplay_board.hpp');
  for (const name of files) hash.update(name).update(readFileSync(join(import.meta.dirname, name)));
  const suffix = kind === 'puct' ? (windows ? '.dll' : '.so') : (windows ? '.exe' : '');
  const output = join(dir, '../build');
  const binary = join(output, kind + '-' + hash.digest('hex').slice(0, 16) + suffix);
  if (existsSync(binary)) return binary;
  mkdirSync(output, { recursive: true });
  const temp = binary + '.' + process.pid + '.tmp';
  try {
    execFileSync('g++', [...flags, join(import.meta.dirname, file), '-o', temp],
      { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
    // 并发首编译只发布一个完整文件。Windows 不能替换另一个任务正在运行的程序。
    if (!existsSync(binary)) {
      try { renameSync(temp, binary); }
      catch (e) { if (!existsSync(binary)) throw e; }
    }
  } finally {
    rmSync(temp, { force: true });
  }
  return binary;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) process.stdout.write(compile(process.argv[2]));

export function buildNative({ exploration }) {
  return { binary: compile('teacher'), exploration };
}

export function nativeSearch(core, { binary, exploration }) {
  const child = spawn(binary, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
  const closed = new Promise(resolve => child.once('close', resolve));
  const stream = child.stdout[Symbol.asyncIterator]();
  child.stdin.write(new Uint8Array(Float64Array.of(exploration).buffer));
  const request = new Int32Array(core.REQUEST_WORDS);
  const bytes = new Uint8Array(request.buffer);
  const { Reply } = core;
  const reply = new Int32Array(core.REPLY_WORDS);
  const output = new Uint8Array(reply.buffer);
  async function search(s, engine, rng, depth, iterations, onChoices, strategy) {
    const job = engine ? onChoices ? 'label' : 'mcts' : 'minimax';
    core.writeSearch(request, s, job, engine ? iterations : depth, rng.snapshot(), 0, strategy);
    child.stdin.write(bytes.subarray(0, 4 * (core.MARKS + s.cells.length)));
    let length = Reply.Header * 4;
    for (let offset = 0; offset < length;) {
      const { value, done } = await stream.next();
      if (done) throw Error('本机搜索进程提前退出');
      output.set(value, offset);
      offset += value.length;
      if (offset >= Reply.Header * 4) length = (Reply.Header + 4 * reply[Reply.Count]) * 4;
    }
    if (onChoices) onChoices(core.readChoices(reply, s.grid.cells));
    rng.restore(reply[Reply.Seed] >>> 0);
    return reply[Reply.Pick];
  }
  search.close = () => {
    child.stdin.end();
    return closed;
  };
  return search;
}
