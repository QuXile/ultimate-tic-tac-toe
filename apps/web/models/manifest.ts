import graph from '@uttt/core/graph.json' with { type: 'json' };
import type { Model } from './catalog';

const valid = (id: unknown) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);

export function parseManifest(text: string, builtin = false): Model[] {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Error('模型清单需要使用 JSON 格式。');
  }
  if (manifest?.graph !== graph.version) throw new Error(`仅支持第 ${graph.version} 版图接口。`);
  const models = manifest.models;
  if (!Array.isArray(models) || !models.length) throw new Error('模型清单为空。');
  const seen = new Set<string>();
  return models.map((m: Model) => {
    if (!valid(m?.id) || m.id === 'auto') throw new Error('模型标识格式无效。');
    const { id, name, heads = 'dual', verified = [], experimental = [], parameters } = m;
    if (typeof heads !== 'string' || !Object.hasOwn(graph.heads, heads)) throw new Error(`模型「${id}」的输出头无效。`);
    if (seen.has(id) || typeof name !== 'string' || !name.trim() ||
        !Array.isArray(verified) || !verified.every(valid) ||
        !Array.isArray(experimental) || !experimental.every(valid) ||
        !(verified.length + experimental.length)) throw new Error(`请检查模型「${id}」的标识、名称和适用规则。`);
    seen.add(id);
    const model: Model = { id, name: name.trim(), heads, verified, experimental, symmetric: builtin && m.symmetric === true };
    for (const key of ['description', 'training', 'version', 'author', 'architecture', 'calibration', 'validation'] as const) {
      const value = m[key];
      if (typeof value === 'string' && value.trim()) model[key] = value.trim();
    }
    if (builtin) {
      const arch = m.network?.arch as keyof typeof graph.architectures;
      const spec = graph.architectures[arch];
      if (!m.asset || m.network?.encoding !== graph.encoding || !Object.hasOwn(graph.architectures, arch) ||
          !spec.heads.includes(heads) || !spec.rules.includes(m.asset.split('/')[0]!)) {
        throw new Error(`请检查内置模型「${id}」的图接口、网络类型和训练规则。`);
      }
      model.sha256 = m.sha256;
      model.asset = m.asset;
      model.network = m.network;
    }
    if (parameters && Number.isSafeInteger(parameters) && parameters > 0) model.parameters = parameters;
    return model;
  });
}
