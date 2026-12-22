import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const technical = /写入|存储|字节|缓存|worker|序列化|格式版本|载荷|兜底|字段|键值|预算|进度文件|标准误|置信区间|保险丝|代价是|快照/;

it('界面用语不出现内部技术术语', () => {
  const hits: string[] = [];
  for (const dir of ['apps/web/src', 'packages/core/src']) {
    for (const path of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      const file = join(dir, path).replaceAll('\\', '/');
      if (!/\.(svelte|ts)$/.test(file) || file.endsWith('.test.ts')) continue;
      if (/core\/src\/(archive\.ts|storage\/save\.ts|ai\/util\.ts|host\/)/.test(file)) continue;
      const text = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|<!--[^]*?-->|^\s*\/\/.*$/gm, '')
        .replace(/['"](?:\.\.\/workers\/(?:ai|estimate)\.worker\.ts|\.\/host\/worker(?:Host)?)['"]/g, '');
      for (const line of text.split('\n')) if (technical.test(line)) hits.push(file + ' ' + line.trim());
    }
  }
  expect(hits).toEqual([]);
});
