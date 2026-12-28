import type { MatchConfig } from '../archive';
import { createPosition } from '../mechanics';
import { calibrationOf, resolveStrategy, searchProfile } from './strategy';
import type { WinRateEstimate } from '../types';

export const CALIBRATION_MIN = 1_000;
export const CALIBRATION_MAX = 100_000;

export type Calibration = 'standard' | 'scoring' | false;

export function calibrationFor({ settings }: Pick<MatchConfig, 'settings'>, strategy = 'auto'): Calibration {
  const profile = searchProfile(createPosition(settings));
  const item = resolveStrategy(profile, 'mcts', strategy, 'rating');
  return item ? calibrationOf(profile.preset, item) : false;
}

function probabilities(advantage: number, tie: number): readonly [number, number, number] {
  const w = Math.exp(advantage), d = Math.exp(tie), l = Math.exp(-advantage);
  const total = w + d + l;
  return [w / total, d / total, l / total];
}

// 半次平滑让零计数也有有限的对数比。积分按执子方拟合，标准按先手拟合。
export function calibrateMcts(estimate: WinRateEstimate, step: number, method: Calibration) {
  if (!method || method === 'scoring' && step < 7 || estimate.engine !== 'mcts' || estimate.decided ||
      estimate.playouts < CALIBRATION_MIN || estimate.playouts > CALIBRATION_MAX) return;
  const { wins, draws, playouts } = estimate;
  const x = Math.log(wins[0] + .5), o = Math.log(wins[1] + .5);
  const lead = (x - o) / 2;
  const draw = Math.log(draws + .5) - (x + o) / 2;
  const budget = Math.log10(playouts / 10_000);
  const late = Math.min(1, Math.max(0, (step - 12) / (method === 'scoring' ? 46 : 38)));

  if (method === 'scoring') {
    const side = step % 2 ? -1 : 1;
    const advantage = (1.46045196 + .24517535 * late + .04131335 * budget) * lead
      + side * (.01103328 - .05454533 * late);
    const tie = 2.4724113 - 1.79560325 * late - .41716737 * budget
      + (1.9610411 - 1.03855649 * late - .23741015 * budget) * draw
      + (-.71163657 + .4469981 * late + .09670006 * budget) * Math.abs(lead);
    return probabilities(advantage, tie);
  }
  const early = 1 - late;

  const advantage = early * (.15 * lead + .25182569)
    + late * (2.08614056 + .40145513 * budget) * lead + .51290749 * Math.tanh(lead);
  const tie = early * (1.04627356 + .26222052 * draw - .57627798 * Math.abs(lead) - .04149544 * budget)
    + late * (1.81269279 + .69544967 * draw + .169427 * Math.abs(lead) - .35271369 * budget)
    - .27217212 * early * late + .85853785 * Math.max(0, draw) + .2772802 * budget * Math.abs(lead);

  return probabilities(advantage, tie);
}
