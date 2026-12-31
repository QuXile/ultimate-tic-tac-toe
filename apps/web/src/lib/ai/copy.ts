import {
  EVALUATIONS, modelExploration, resolveModel, resourcesFor,
  type AISeat, type ModelSet, type Seat, type SettingDef, type Settings, type SettingValue,
} from '@uttt/core';
import { selectSeatModel } from '../../../models/catalog';
import { activeSettings, describeEvaluation } from '../settings/presets';
import { choiceSummary, initialChoice } from './library';
import { ratingTime } from './ratingSettings';
import type { EvaluationTarget } from '../params.svelte';

export const sections = [
  { id: 'rating', title: '局面分析' },
  { id: 'fairness', title: '公平性' },
  { id: 'heatmap', title: '首步热力图' },
] as const;

export interface Method {
  engine: 'mcts' | 'gnn';
  key: string;
}

// 跨用途只提取生效且单位一致的上限。每批、每个候选的用量不能当成每手用量。
interface Shared extends Method {
  stepMs?: number;
  perMove?: number;
  mode?: 'value' | 'puct';
  exploration?: number;
  opening?: { id: keyof typeof EVALUATIONS; raw: Settings };
}

export function seatMethod({ aiId, settings: s }: AISeat): Shared | undefined {
  const neural = aiId === 'gnn';
  if (!neural && aiId !== 'mcts' && aiId !== 'dual') return;
  const shared: Shared = neural ? { engine: 'gnn', key: String(s['model'] ?? 'auto') }
    : { engine: 'mcts', key: String(s['strategy'] ?? 'auto') };
  // 策略头直接选点与价值头直接预测不是同一种操作。
  if (neural && s['mode'] === 'policy') return shared;
  if (neural) {
    shared.mode = 'puct';
    shared.exploration = Number(s['exploration']);
  }
  if (s['budget'] !== 'time') shared.perMove = Number(s[neural ? 'visits' : 'iterations']);
  if (s['budget'] === 'time' || s['budget'] === 'both') shared.stepMs = Number(s['timeLimitMs']);
  return shared;
}

export function methodKey(id: EvaluationTarget, engine: string) {
  return id === 'rating' ? engine : engine === 'gnn' ? EVALUATIONS[id].model : EVALUATIONS[id].strategy;
}

const engineKey = (id: EvaluationTarget) => id === 'rating' ? 'engine' : EVALUATIONS[id].engine;

export function evaluationMethod(id: EvaluationTarget, values: Settings): Method {
  const engine = values[engineKey(id)] === 'gnn' ? 'gnn' : 'mcts';
  return { engine, key: String(values[methodKey(id, engine)] ?? 'auto') };
}

export function evaluationSource(id: EvaluationTarget, raw: Settings): Shared {
  const shared: Shared = evaluationMethod(id, raw);
  if (id === 'rating') {
    if (raw['limit'] === 'step') shared.stepMs = Number(raw['stepMs']);
    if (shared.engine === 'gnn') {
      shared.mode = raw['mode'] === 'value' ? 'value' : 'puct';
      if (shared.mode === 'puct') shared.exploration = Number(raw['exploration']);
    }
    return shared;
  }
  const profile = EVALUATIONS[id];
  shared.opening = { id, raw };
  if (shared.engine === 'gnn') {
    shared.mode = raw[profile.search] === 'verify' ? 'puct' : 'value';
    if (shared.mode === 'puct') {
      shared.perMove = Number(raw[profile.visits]);
      shared.exploration = Number(raw[profile.exploration]);
    }
  } else if (raw[profile.method] === 'duel') {
    shared.perMove = Number(raw[profile.movePlayouts]);
  }
  return shared;
}

// 保留 auto，在目标的规则和用途下重新解析。普通切换方法不触碰其他设置。
export function evaluationPatch(id: EvaluationTarget, method: Method): Settings {
  return { [engineKey(id)]: method.engine, [methodKey(id, method.engine)]: method.key };
}

function inRange(fields: readonly SettingDef[], key: string, value: number) {
  const def = fields.find(f => f.key === key)!;
  return value >= (def.min ?? -Infinity) && value <= (def.max ?? Infinity);
}

// 局面分析的 0 表示随模型自动选择。其他页面只接受具体数值，按目标实际使用的模型换算。
function copyExploration(from: Shared, models: ModelSet, id: 'seat' | keyof typeof EVALUATIONS,
  patch: Record<string, SettingValue>, fields: string[]) {
  if (from.exploration === undefined) return;
  const value = from.exploration === 0 ? modelExploration(resolveModel(models, from.key, id)?.heads) : from.exploration;
  if (value < 0.1) {
    fields.push('探索系数超出范围，保留原值');
    return;
  }
  patch[id === 'seat' ? 'exploration' : EVALUATIONS[id].exploration] = value;
  fields.push('探索系数 ' + value);
}

// 公平性和热力图共用设置定义，连同另一种计算方式的参数一起复制，只写目标组。
function copyOpening(from: NonNullable<Shared['opening']>, id: keyof typeof EVALUATIONS, models: ModelSet) {
  const profile = EVALUATIONS[from.id], target = EVALUATIONS[id];
  const inactive = from.raw[profile.engine] === 'gnn' ? 'mcts' : 'gnn';
  const patch: Record<string, SettingValue> = {};
  let skipped = '';
  for (const { key } of target.all) {
    const value = from.raw[from.id + key.slice(id.length)]!;
    if (key === methodKey(id, inactive) && value !== 'auto' && !initialChoice(inactive, models, value, id)) {
      skipped = inactive === 'gnn' ? '，保留目标的备用模型' : '，保留目标的备用策略';
      continue;
    }
    patch[key] = value;
  }
  const active = activeSettings(target.all, patch);
  const mode = active[target.method] === 'duel' ? '逐手对弈 · ' : active[target.method] === 'quick' ? '快速模拟 · ' : '';
  const scope = (patch[target.enabled] ? '开启评估' : '关闭评估') + ' · ' + mode + describeEvaluation(active) + skipped;
  return { patch, scope };
}

interface Destination {
  id: EvaluationTarget;
  models: ModelSet;
  raw: Settings;
}

export function copiedEvaluation({ id, models, raw }: Destination, from: Shared) {
  if (id !== 'rating' && from.opening) return copyOpening(from.opening, id, models);
  const patch = { ...evaluationPatch(id, from) };
  const fields: string[] = [];
  if (id === 'rating') {
    if (from.mode) {
      patch['mode'] = from.mode;
      fields.push(from.mode === 'puct' ? '引导搜索' : '直接预测');
    }
    if (from.exploration !== undefined) {
      patch['exploration'] = from.exploration;
      fields.push('探索系数 ' + from.exploration);
    }
    if (from.stepMs !== undefined) {
      if (inRange(ratingTime, 'stepMs', from.stepMs)) {
        patch['limit'] = 'step';
        patch['stepMs'] = from.stepMs;
        fields.push('每步限时 ' + from.stepMs + ' 毫秒');
      } else fields.push('每步限时超出范围，保留原值');
    }
  } else {
    const profile = EVALUATIONS[id];
    if (from.mode) {
      patch[profile.search] = from.mode === 'puct' ? 'verify' : 'value';
      fields.push(from.mode === 'puct' ? '逐手对弈' : '直接预测');
      copyExploration(from, models, id, patch, fields);
    }
    if (from.perMove !== undefined) {
      const mcts = from.engine === 'mcts', key = mcts ? profile.movePlayouts : profile.visits;
      if (inRange(profile.all, key, from.perMove)) {
        if (mcts) patch[profile.method] = 'duel';
        patch[key] = from.perMove;
        fields.push((mcts ? '逐手对弈，每步模拟 ' : '每步访问 ') + from.perMove + ' 次');
      } else fields.push(mcts ? '每步模拟次数超出范围，保留原设置' : '访问次数超出范围');
    }
    if (from.mode === 'puct' && patch[profile.visits] === undefined)
      fields.push('沿用每步访问 ' + raw[profile.visits] + ' 次');
  }
  return { patch, scope: fields.join(' · ') };
}

export function copiedSeat(from: Shared | AISeat, previous: AISeat, models: ModelSet, current: Seat = previous) {
  if ('aiId' in from) return { seat: { ...from, settings: { ...from.settings } }, scope: '全部棋手设置' };
  const settings: Record<string, SettingValue> = from.engine === 'gnn' ? { ...selectSeatModel(previous.settings, models, from.key) }
    : { ...previous.settings, strategy: from.key };
  const fields: string[] = [];
  if (current.kind === 'ai' && 'noteInfo' in settings) settings['noteInfo'] = current.settings['noteInfo'] ?? false;
  if (from.mode === 'puct') {
    settings['mode'] = 'puct';
    fields.push('引导搜索');
    copyExploration(from, models, 'seat', settings, fields);
  }
  if (from.perMove !== undefined) {
    const mcts = from.engine === 'mcts';
    settings[mcts ? 'iterations' : 'visits'] = from.perMove;
    if (settings['budget'] === 'time') settings['budget'] = 'both';
    fields.push((mcts ? '每步模拟 ' : '每步访问 ') + from.perMove + ' 次');
  }
  if (from.stepMs !== undefined && settings['mode'] !== 'policy') {
    settings['timeLimitMs'] = from.stepMs;
    if (settings['budget'] === 'work') settings['budget'] = 'both';
    fields.push('每步限时 ' + from.stepMs + ' 毫秒');
  }
  const seat: AISeat = { kind: 'ai', aiId: from.engine, settings };
  return { seat, scope: fields.join(' · ') };
}

// 棋手间复制也逐项检查，尤其是混合决策的第二路。已在目标上确认过的同一选择可直接沿用。
export function seatTrials(next: AISeat, current: Seat, models: ModelSet) {
  return resourcesFor(next.aiId).flatMap(({ kind, key }) => {
    const id = String(next.settings[key] ?? 'auto');
    if (current.kind === 'ai' && current.aiId === next.aiId && current.settings[key] === id) return [];
    const detail = choiceSummary(kind, models, id, 'seat');
    return detail.warning && !detail.issue ? [detail.name] : [];
  });
}
