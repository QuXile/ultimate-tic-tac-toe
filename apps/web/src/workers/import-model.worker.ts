import { BUILTIN_PRESETS, graphEncoder, presetSettings, gameRule as rule } from '@uttt/core';
import type { Model } from '../../models/catalog';
import { openModel } from '../../models/loader';
import { addLocalModels } from '../../models/local-db';
import { parseManifest } from '../../models/manifest';
import { runtime } from './models';

function probe(id: string) {
  const preset = BUILTIN_PRESETS.find(p => p.id === id);
  if (!preset && id !== rule.meta.id) throw new Error('未找到规则预设「' + id + '」。');
  const start = rule.create(preset ? presetSettings(preset) : rule.defaults());
  return graphEncoder(start)(start, rule.legal(start, start.grid));
}

async function modelId(bytes: ArrayBuffer, info: Model) {
  // 同一份权重和规则声明可找回存档中的座位。普通 HTTP 局域网没有 SubtleCrypto。
  let key: Uint8Array;
  if (crypto.subtle) {
    const weights = await crypto.subtle.digest('SHA-256', bytes);
    const scope = [[...info.verified].sort(), [...info.experimental].sort()];
    const input = new Blob([weights, JSON.stringify(scope)]);
    key = new Uint8Array(await crypto.subtle.digest('SHA-256', await input.arrayBuffer()), 0, 16);
  } else {
    key = crypto.getRandomValues(new Uint8Array(16));
  }
  return 'local-' + Array.from(key, b => b.toString(16).padStart(2, '0')).join('');
}

async function inspect(file: File, info: Model) {
  const bytes = await file.arrayBuffer();
  const id = await modelId(bytes, info);
  const blob = new Blob([bytes]);
  const { session, heads, predict } = await openModel(runtime, new Uint8Array(bytes), file.name, info.heads);
  try {
    for (const preset of [...info.verified, ...info.experimental]) {
      const { wdl, policy } = await predict(probe(preset));
      if (!wdl.every(Number.isFinite) || (policy && !policy.every(Number.isFinite))) {
        throw new Error(`模型「${file.name}」输出了无效数值。`);
      }
    }
  } finally {
    await session.release();
  }
  const model: Model = { ...info, id, heads, bytes: file.size, local: true, unverified: true };
  return { model, file: blob };
}

async function install(files: File[], presetId: string) {
  const json = files.filter(f => /\.json$/i.test(f.name));
  const models = files.filter(f => /\.onnx$/i.test(f.name));
  if (!models.length || json.length > 1 || json.length + models.length !== files.length) {
    throw new Error('请选择 ONNX 文件，可附带一份 JSON 模型清单。');
  }
  const manifest = json[0] && parseManifest(await json[0].text());
  const entries = [];
  for (const file of models) {
    const name = file.name.slice(0, -5);
    const info = manifest?.find(m => m.id === name);
    if (manifest && !info) throw new Error(`清单中未找到「${file.name}」，请检查文件名。`);
    entries.push(await inspect(file, info ?? { id: name, name, verified: [presetId], experimental: [] }));
  }
  await addLocalModels(entries);
  return entries.map(e => e.model);
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ models: await install(data.files, data.presetId) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '本地模型导入失败。' });
  }
};
