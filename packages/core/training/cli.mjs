import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const venv = resolve(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const python = process.env.UTTT_PYTHON || (existsSync(venv) ? venv : 'python');
const env = { ...process.env, PYTHONUTF8: '1' };
const tests = process.argv[2] === 'test';
const args = tests ? ['-m', 'unittest', 'discover', '-s', import.meta.dirname, '-p', 'test_*.py']
  : [resolve(import.meta.dirname, 'cli.py')];
if (tests) env.UTTT_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'uttt-test-'));
try {
  const proc = spawnSync(python, ['-B', '-u', ...args, ...process.argv.slice(tests ? 3 : 2)], { stdio: 'inherit', env });
  if (proc.error) throw proc.error;
  process.exitCode = proc.status ?? 1;
} finally {
  if (tests) rmSync(env.UTTT_DATA_DIR, { recursive: true, force: true });
}
