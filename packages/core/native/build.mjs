import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';

const dir = import.meta.dirname;
for (const name of ['rules', 'search', 'inference']) {
  const hash = createHash('sha256');
  for (const file of readdirSync(dir).sort()) {
    if ((name !== 'inference' && file.endsWith('.hpp')) || file === name + '.cpp' || file === 'build.mjs') {
      hash.update(file).update(readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
    }
  }
  const source = hash.digest();
  const file = new URL(name + '.wasm', import.meta.url);
  if (process.argv.includes('--check')) {
    const module = new WebAssembly.Module(readFileSync(file));
    const [stamp] = WebAssembly.Module.customSections(module, 'src');
    if (!stamp || !source.equals(new Uint8Array(stamp))) throw Error(name + '.wasm 与源码不一致，请运行 pnpm build:search');
    continue;
  }
  execFileSync(process.env.WASM_CXX || 'clang++', [
    '--target=wasm32', '-O3', '-std=c++17', '-ffp-contract=off', '-fno-exceptions', '-fno-rtti',
    ...(name === 'inference' ? ['-msimd128'] : name === 'search' ? ['-fno-unroll-loops'] : []),
    '-nostdlib', '-mbulk-memory', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--max-memory=' + (name === 'search' ? 256 : 128) * 1024 * 1024,
    '-Wl,-z,stack-size=' + ({ rules: 64, search: 320, inference: 320 }[name] * 1024), name + '.cpp', '-o', name + '.wasm',
  ], { cwd: dir, stdio: 'inherit', windowsHide: true });
  appendFileSync(file, Buffer.concat([Buffer.from([0, 4 + source.length, 3]), Buffer.from('src'), source]));
}
