import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { errorHint, headline, sentence } from './uiText';

it('标题不带句号，正文补足标点，保留名称、数值和省略号', () => {
  expect(headline('已载入「变例。」。 ')).toBe('已载入「变例。」');
  expect(sentence('目标误差 ±1.5%')).toBe('目标误差 ±1.5%。');
  for (const text of ['暂不可用。', '确认清空？', '正在连接…', '', undefined])
    expect(sentence(text)).toBe(text);
});

it('保留可读的报错原因，浏览器内部错误只显示恢复方法', () => {
  const hint = '请重新加载。';
  expect(errorHint(new Error('缺少模型文件'), hint)).toBe('缺少模型文件。');
  for (const reason of ['NetworkError', '无法加载 http://localhost/test.js', 'TypeError: 读取失败', '失败\n    at main.js:1'])
    expect(errorHint(reason, hint)).toBe(hint);
});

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
        .replace(/['"](?:\.\.\/workers\/search\.worker\.ts|\.\/host\/worker(?:Host)?)['"]/g, '');
      for (const line of text.split('\n')) if (technical.test(line)) hits.push(file + ' ' + line.trim());
    }
  }
  expect(hits).toEqual([]);
});
