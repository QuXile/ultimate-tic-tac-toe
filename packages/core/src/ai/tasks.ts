import type { Position } from '../engine';
import type { AISearchContext, Rule, SearchRequest } from '../rule';
import { createRng } from '../rng';
import { checkSettings } from '../settings';
import type { Settings, WinRateBudget, WinRateEstimate } from '../types';
import { estimateWinRateMcts } from '../winRate';
import { evaluateNeural } from './neural/evaluate';
import type { Predictor } from './neural/graph';

export interface EstimateRequest {
  readonly settings: Settings;
  readonly state: Position;
  readonly budget: WinRateBudget;
  readonly rngSeed?: number;
}

export type ModelLoader = (id: string, rule: Rule, settings: Settings) => Promise<Predictor>;

export function movePlan(rule: Rule, { aiId, settings }: Pick<SearchRequest, 'aiId' | 'settings'>) {
  const factory = rule.ais.find(ai => ai.id === aiId);
  if (!factory) throw new Error('此规则没有该 AI。');
  const checked = checkSettings(factory.settings(), settings);
  if (!checked.ok) throw new Error(Object.values(checked.errors)[0] ?? 'AI 参数无效。');
  return { factory, settings: checked.values };
}

function predictor(load: ModelLoader | undefined, rule: Rule, settings?: Settings) {
  return (id: string) => {
    if (!load || !settings) throw new Error('当前环境无法加载模型。');
    return load(id, rule, settings);
  };
}

export function chooseMove(rule: Rule, request: SearchRequest, context: AISearchContext, load?: ModelLoader) {
  const { factory, settings } = movePlan(rule, request);
  const ai = factory.create(settings, { ...context, loadModel: predictor(load, rule, request.ruleSettings) });
  return ai.selectMove(request.state, request.player);
}

export function evaluatePosition(rule: Rule, request: EstimateRequest, load?: ModelLoader): WinRateEstimate | Promise<WinRateEstimate> {
  const { state, settings, budget, rngSeed } = request;
  const rng = rngSeed === undefined ? undefined : createRng(rngSeed);
  const { neural } = budget;
  if (!neural) return estimateWinRateMcts(rule, rule.grid(settings), state, { budget, rng });
  const predict = predictor(load, rule, settings);
  return evaluateNeural(rule, state, { ...budget, neural }, () => predict(neural.model), rng);
}
