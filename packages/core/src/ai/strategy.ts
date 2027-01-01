import type { Position } from '../mechanics/access';
import { rulesKernel } from '../mechanics/kernel';
import { identifyPreset } from '../presets';
import type { SettingDef } from '../types';

// 顺序对应 native/game.hpp 的 RuleProfile 和 Kernel。规则只描述局面结构，不能替算法选策略。
const shapes = ['line', 'claim', 'points', 'cross', 'exclusive', 'combined'] as const;
const kernels = ['standard', 'scoring', 'general'] as const;
type Shape = typeof shapes[number];

export interface SearchProfile {
  kind: Shape;
  preset?: string;
  kernel: typeof kernels[number];
}

export function searchProfile(s: Position): SearchProfile {
  const { engine } = rulesKernel(s);
  const kind = shapes[engine.profile() - 1]!, kernel = kernels[engine.kernel()]!;
  return { kind, kernel, preset: identifyPreset(s) };
}

export type StrategyFamily = 'mcts' | 'minimax';
export type AiPurpose = 'seat' | 'rating' | 'fairness' | 'heatmap';
export type StrategyStatus = 'verified' | 'untested' | 'incompatible';

export interface Strategy {
  id: string;
  name: string;
  description: string;
  kind?: Shape;
  verified: readonly string[];
  calibration?: 'standard' | 'scoring';
}

// 两种算法都经过换边对照的玩法。只改首步不改变适用范围。
const tested = {
  line: ['standard-default', 'standard-cancel', 'standard-lead'],
  claim: ['conquest-default', 'conquest-retake', 'conquest-first'],
  points: ['scoring-default'],
  cross: ['scoring-cross-balanced'],
  exclusive: ['scoring-exclusive'],
  combined: ['line-points', 'territory-sprint'],
};

function strategy(kind: Shape, name: string, description: string, options?: Partial<Pick<Strategy, 'id' | 'verified' | 'calibration'>>): Strategy {
  return { id: kind, kind, name, description, verified: tested[kind], ...options };
}

export const STRATEGIES: Record<StrategyFamily, readonly Strategy[]> = {
  mcts: [
    strategy('line', '连宫攻防', '优先检查一手胜负，模拟时争夺全盘连宫的关键位置，并抢先完成或阻挡宫内连线。', { calibration: 'standard' }),
    strategy('claim', '抢宫模拟', '优先争夺能直接达标的宫，结合宫内攻防模拟剩余对局。'),
    strategy('points', '宫内计分', '模拟中优先成线和挡线，比较终局胜负，并用分差区分走法。', { calibration: 'scoring' }),
    strategy('cross', '宫间计分', '按宫内和宫间连线计算分差。三阶连三的模拟不偏向宫内成线，以免忽略宫间连线的机会。'),
    strategy('exclusive', '独占计分', '按各方可进入的宫模拟，优先成线和挡线，按终局结果和分差回传。'),
    strategy('combined', '组合目标', '按生效的即时目标和终局比较顺序模拟，根据争宫和连线条件调整选点。'),
    { id: 'classic', name: '经典 MCTS', description: '树内比较走法，模拟阶段从所有合法空格均匀选点。只按胜、和、负回传，不加连线偏好或分差奖励。', verified: [] },
  ],
  minimax: [
    strategy('line', '连宫评估', '同时评价全盘连宫的威胁、宫内攻防和下一手指引，优先搜索能改变归属的着法。'),
    strategy('claim', '抢宫评估', '按目标宫数、现有归属和未决宫的争夺机会评估，优先争取达标并阻挡对方。'),
    strategy('points', '宫内分差', '结合当前分差、可新增的宫内线和下一宫的威胁，优先检查能结束对局的走法。'),
    strategy('cross', '宫间分差', '同时评估宫内与宫间的连线机会，先搜索得分、阻挡或可能直接结算的着法。'),
    strategy('exclusive', '独占与分差', '在分差之外计入独占宫内仍可争取的连线，按双方各自的落子权限搜索。'),
    strategy('combined', '组合目标', '综合即时目标、归属、连线潜力与首项终局指标估计局势。到达终局时依次比较全部指标。'),
  ],
};

export type Resource = { kind: StrategyFamily | 'gnn'; key: 'model' | 'strategy' | 'minimaxStrategy' };
const simulation: Resource = { kind: 'mcts', key: 'strategy' };
const evaluation: Resource = { kind: 'minimax', key: 'strategy' };
const resources: Record<string, readonly Resource[]> = {
  mcts: [simulation], minimax: [evaluation], gnn: [{ kind: 'gnn', key: 'model' }],
  dual: [simulation, { kind: 'minimax', key: 'minimaxStrategy' }],
};

export function resourcesFor(algorithm: string) {
  return resources[algorithm] ?? [];
}

export function strategySetting(family: StrategyFamily, key = 'strategy'): SettingDef {
  return {
    key, label: family === 'mcts' ? '模拟策略' : '评估策略', type: 'select', default: 'auto',
    options: [{ value: 'auto', label: '自动匹配' },
      ...STRATEGIES[family].map(s => ({ value: s.id, label: s.name }))],
  };
}

export function strategyStatus(profile: SearchProfile, item: Strategy): StrategyStatus {
  if (!item.kind) return 'verified';
  if (item.kind !== profile.kind) return 'incompatible';
  return profile.preset && item.verified.includes(profile.preset) ? 'verified' : 'untested';
}

export function resolveStrategy(profile: SearchProfile, family: StrategyFamily, value: unknown = 'auto', purpose: AiPurpose = 'seat') {
  const list = STRATEGIES[family];
  if (value !== 'auto') {
    const item = list.find(s => s.id === value);
    return item && strategyStatus(profile, item) !== 'incompatible' ? item : undefined;
  }
  const eligible = (s: Strategy) => strategyStatus(profile, s) === 'verified';
  if (purpose === 'rating') {
    const calibrated = list.find(s => s.calibration && eligible(s) && calibrationOf(profile.preset, s));
    if (calibrated) return calibrated;
  }
  return list.find(eligible);
}

export function calibrationOf(preset: string | undefined, item: Strategy) {
  return preset === 'standard-default' && item.calibration === 'standard' ||
    preset === 'scoring-default' && item.calibration === 'scoring' ? item.calibration : false;
}

export function nativeStrategy(item: Strategy) {
  return item.kind ? shapes.indexOf(item.kind) + 1 : 0;
}

// 给试用提示和对照试验查找结构相容的专用实现。自动匹配必须另查验证范围。
export function specializedStrategy(profile: SearchProfile, family: StrategyFamily) {
  return STRATEGIES[family].find(s => s.kind === profile.kind);
}

export function strategyIssue(profile: SearchProfile, family: StrategyFamily, value: unknown = 'auto') {
  if (resolveStrategy(profile, family, value)) return null;
  if (value !== 'auto') return '所选' + (family === 'mcts' ? '模拟' : '评估') + '策略不兼容当前规则';
  const trial = specializedStrategy(profile, family);
  return '暂无已验证的评估策略' + (trial ? '，可手动试用「' + trial.name + '」' : '');
}
