import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const venv = resolve(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const python = process.env.UTTT_PYTHON || (existsSync(venv) ? venv : 'python');
const proc = spawnSync(python, ['-B', '-u', resolve(import.meta.dirname, 'cli.py'), ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1' },
});
if (proc.error) throw proc.error;
process.exitCode = proc.status ?? 1;
