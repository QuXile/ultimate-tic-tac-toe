import type { Position } from '../mechanics/access';
import { rulesKernel } from '../mechanics/kernel';
import { identifyPreset } from '../presets';
import type { SettingDef } from '../types';

// 第一个值对应 native/game.hpp 的 Strategy。是否适用由生效规则决定，与预设名无关。
export const STRATEGIES = {
  classic: [0, '经典 MCTS', '只按合法空格均匀模拟到终局，按胜、和、负回传。不加连线偏好或分差奖励。'],
  line: [1, '大盘连线', '争夺能在大盘成线的宫，结合宫内威胁和下一手指引。'],
  claim: [2, '抢占宫数', '按目标宫数和争夺机会判断，优先占宫并防范对方直接达标。'],
  points: [3, '宫内计分', '估计宫内连线和分差，考虑把对手送到满宫时的结算。'],
  cross: [4, '跨宫计分', '同时统计宫内线与跨宫线，评估整盘的连线机会。'],
  exclusive: [5, '独占计分', '结合分差、独占宫的剩余空间和双方落子权限判断。'],
  combined: [6, '组合目标', '优先争取即时获胜，结合归属、连线潜力与终局首项估计局势。终局依次比较所有项目。'],
} as const;
export type Strategy = keyof typeof STRATEGIES;
export type StrategyFamily = 'mcts' | 'minimax' | 'dual';
export type StrategyStatus = 'verified' | 'untested' | 'incompatible';
export const STRATEGY_IDS = (Object.keys(STRATEGIES) as Strategy[])
  .sort((a, b) => STRATEGIES[a][0] - STRATEGIES[b][0]);

export function strategyFamily(id: string): id is StrategyFamily {
  return id === 'mcts' || id === 'minimax' || id === 'dual';
}

export function strategySetting(family: StrategyFamily): SettingDef {
  return {
    key: 'strategy', label: '搜索策略', type: 'select', default: 'auto',
    options: [{ value: 'auto', label: '自动匹配' },
      ...STRATEGY_IDS.filter(key => family === 'mcts' || key !== 'classic')
        .map(value => ({ value, label: STRATEGIES[value][1] }))],
  };
}

export interface SearchProfile {
  strategy: Strategy;
  verified: boolean;
}

// 验证范围按实际玩法匹配。新预设须经过换边对照才能列入。
const verified = new Set([
  'standard-default', 'standard-cancel', 'scoring-default', 'scoring-cross-balanced', 'scoring-exclusive',
  'conquest-default', 'conquest-first', 'conquest-retake', 'line-points', 'territory-sprint',
]);

export function searchProfile(s: Position): SearchProfile {
  const strategy = STRATEGY_IDS[rulesKernel(s).engine.profile()]!;
  const preset = identifyPreset(s);
  return { strategy, verified: !!preset && verified.has(preset) };
}

export function strategyStatus(profile: SearchProfile, family: StrategyFamily, key: Strategy): StrategyStatus {
  if (key === 'classic') return family === 'mcts' ? 'verified' : 'incompatible';
  if (key !== profile.strategy) return 'incompatible';
  return profile.verified ? 'verified' : 'untested';
}

export function resolveStrategy(profile: SearchProfile, family: StrategyFamily, value: unknown = 'auto'): Strategy | null {
  if (value === 'auto') return profile.verified ? profile.strategy : family === 'mcts' ? 'classic' : null;
  const id = value as Strategy;
  return strategyStatus(profile, family, id) === 'incompatible' ? null : id;
}

export function strategyIssue(profile: SearchProfile, family: StrategyFamily, value: unknown = 'auto') {
  if (resolveStrategy(profile, family, value)) return null;
  return value === 'auto' ? '无已验证的评估策略，可手动试用「' + STRATEGIES[profile.strategy][1] + '」'
    : '所选搜索策略不兼容当前规则';
}
