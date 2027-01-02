import type { Position } from '../engine';
import { rulesKernel } from '../mechanics/kernel';
import { identifyPreset } from '../presets';
import type { SettingDef } from '../types';
import type { Calibration } from './calibration';

// 对应 native/game.hpp。配置和详情只读取引擎选中的优化，不在界面推断启用条件。
const shapes = ['line', 'claim', 'points', 'cross', 'exclusive', 'combined'] as const;
const kernels = ['standard', 'scoring', 'general'] as const;
export const MCTS_FEATURES = {
  tactics: 1, free: 2, prior: 4, lead: 8, margin: 16, adaptive: 32, standard: 64,
  points: 128, cross: 256, filter: 512, root: 1024,
} as const;

export function searchProfile(s: Position) {
  const preset = identifyPreset(s);
  const { engine } = rulesKernel(s);
  return {
    kind: shapes[engine.profile() - 1]!, kernel: kernels[engine.kernel()]!, preset,
    mctsFeatures: engine.mctsFeatures(0), estimateFeatures: engine.mctsFeatures(1),
  };
}

export type SearchProfile = ReturnType<typeof searchProfile>;
export type StrategyFamily = 'mcts' | 'minimax';
export type AiPurpose = 'seat' | 'rating' | 'fairness' | 'heatmap';

const minimax = {
  'standard-default': 'standard', 'standard-lead': 'lead',
  'scoring-default': 'points', 'scoring-cross-balanced': 'cross',
} as const;
const names = { standard: '标准连宫', lead: '连线争宫', points: '宫内计分', cross: '宫间计分' };
export const MINIMAX_UNAVAILABLE = '当前玩法不支持 Minimax';

export interface SearchPlan {
  name: string;
  kernel: SearchProfile['kernel'];
  mode: 'auto' | 'classic' | 'blocked';
  strategy: 'auto' | 'classic';
  minimax?: keyof typeof names;
  features: number;
  calibration: Calibration;
  issue: string | null;
}

export function searchSetting(key = 'strategy'): SettingDef {
  return {
    key, label: '模拟方式', type: 'select', default: 'auto',
    options: [{ value: 'auto', label: '自动优化' }, { value: 'classic', label: '经典 MCTS' }],
  };
}

export function searchPlan(profile: SearchProfile, family: StrategyFamily, value: unknown = 'auto', estimate = false): SearchPlan {
  const { preset, kernel } = profile;
  if (family === 'minimax') {
    const id = preset && Object.hasOwn(minimax, preset) ? minimax[preset as keyof typeof minimax] : undefined;
    return {
      name: id ? names[id] : '不支持', minimax: id, kernel, mode: id ? 'auto' : 'blocked',
      strategy: 'auto', features: 0, calibration: false, issue: id ? null : MINIMAX_UNAVAILABLE,
    };
  }
  if (value === 'classic') return {
    name: '经典 MCTS', kernel: 'general', mode: 'classic', strategy: 'classic', features: 0, calibration: false, issue: null,
  };
  return {
    name: '自动优化', kernel, mode: 'auto', strategy: 'auto', features: estimate ? profile.estimateFeatures : profile.mctsFeatures,
    calibration: preset === 'standard-default' ? 'standard' : preset === 'scoring-default' ? 'scoring' : false,
    issue: null,
  };
}
