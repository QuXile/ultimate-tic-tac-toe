import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { openingKey } from './corpus.mjs';
import imported from './imported-sampling.json' with { type: 'json' };

// M8 按前六手的顺序分组。其后的采样把交换同色着法后到达同一局面的棋谱也合并。
export function openingOf(maps, ordered) {
  return ordered ? path => maps.map(m => path.slice(0, 6).map(i => m[i]).join('.')).sort()[0]
    : path => openingKey(maps, path);
}

function archived(root, path) {
  const dir = join(root, dirname(path));
  const meta = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const bytes = readFileSync(join(root, path));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.files[basename(path)].sha256, path);
  return JSON.parse(bytes);
}

function sampling(dir, config, meta, replay) {
  const file = join(dir, 'sampling.json');
  if (existsSync(file)) {
    const data = readFileSync(file);
    const digest = config.sampling ?? meta.files?.['sampling.json']?.sha256;
    assert.equal(createHash('sha256').update(data).digest('hex'), digest, '采样清单与批次不符');
    const plan = JSON.parse(data);
    if (config.sampling) assert.deepEqual(plan.settings, config.settings);
    return plan;
  }
  const games = meta.files?.['games.jsonl'];
  // 旧采样没有独立清单。只接受原批次，按归档的采样代码和输入重建排除范围。
  const profile = imported[meta.id.split('/')[0]];
  const pilot = profile?.pilots?.[meta.id];
  const batch = profile?.batches[meta.id] ?? pilot;
  assert(meta.imported && batch && games?.origin?.[0] === batch[0] && games.sha256 === batch[1],
    '缺少可核实的历史采样清单 ' + meta.id);
  if (pilot) {
    // M8 试采早于正式批次，不能套用后者的排除清单。只保留原来的只读复盘。
    assert(replay, '缺少排除依据的试采不能加入训练');
    console.warn(meta.id, '只读试采，历史排除范围未核实，不能作为训练批次。');
    return { preset: profile.preset, excluded: [], ordered: true };
  }
  const root = join(dir, '../../..');
  const excluded = archived(root, profile.sampling);
  if (profile === imported['local-lines']) {
    const paths = archived(root, profile.dataset + '/paths.json');
    const split = archived(root, profile.dataset + '/split.json');
    assert.equal(paths.length, split.length);
    split.forEach(([part], i) => { if (part !== 'train') excluded.push(paths[i]); });
  }
  return { preset: profile.preset, excluded, ordered: profile === imported.standard };
}

export function gameSeed(seed, index, retries = 0) {
  return ((seed ^ Math.imul(index, 0x9e3779b1)) + Math.imul(retries, 0x85ebca6b)) >>> 0;
}

export function checkSampling(dir, config, maps, replay = false) {
  const meta = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const { preset, excluded, ordered } = sampling(dir, config, meta, replay);
  const opening = openingOf(maps, ordered);
  const held = new Set(excluded.map(opening));
  const orbits = [];
  for (let i = 0; i < 81; i++) {
    const group = [...new Set(maps.map(m => m[i]))].sort((a, b) => a - b);
    if (group[0] === i) orbits.push(group);
  }
  assert.equal(orbits.length, 15);
  const focus = preset.length > 0;
  return ({ id, stratum, prefix, moves, seed, retries }) => {
    assert(Number.isInteger(retries) && retries >= 0 && retries < 256);
    assert.equal(seed, gameSeed(config.seed, id, retries));
    const block = Math.floor(id / 5), kind = id % 5;
    if (focus && kind < 3) {
      assert.equal(stratum, 'preset');
      assert.deepEqual(prefix, [preset[(block * 3 + kind) % preset.length]]);
    } else if (!focus && kind < 2) {
      assert.equal(stratum, kind ? 'wide' : 'natural');
      assert.deepEqual(prefix, []);
    } else {
      const index = focus ? block * 2 + kind - 3 : block * 3 + kind - 2;
      const group = orbits[index % orbits.length];
      assert.equal(stratum, focus ? 'all' : 'balanced');
      assert.deepEqual(prefix, [group[Math.floor(index / orbits.length) % group.length]]);
    }
    const key = opening(prefix.concat(moves));
    assert(!held.has(key), '自弈使用了留出开局');
    return key;
  };
}
