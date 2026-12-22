import type { Move, Settings, WinRateEstimate } from '../types';
import type { Predictor } from '../ai/neural/graph';
import { evaluateNeural } from '../ai/neural/evaluate';
import type { AnyRule, SearchRequest } from '../rule';
import { resolveAiSettings } from '../ai';
import { createRng } from '../rng';
import { estimateWinRateMcts } from '../winRate';
import type { EstimateRequest } from './workerHost';

export interface WorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

type RuleLookup = (ruleId: string) => AnyRule | undefined;
export type ModelLoader = (id: string, rule: AnyRule, settings: Settings) => Promise<Predictor>;
type Answer<T> = { result: T; note?: string };

export type Reply<T> = { id: number } & (Answer<T> | { error: string });

function listen<Request, Result>(
  scope: WorkerScope,
  lookup: RuleLookup,
  run: (rule: AnyRule, request: Request) => Answer<Result> | Promise<Answer<Result>>,
): void {
  scope.addEventListener('message', async ({ data }) => {
    const { id, ruleId, request } = data as { id: number; ruleId: string; request: Request };
    let reply: Reply<Result>;
    try {
      const rule = lookup(ruleId);
      if (!rule) throw new Error(`未知规则 ${ruleId}`);
      reply = { id, ...await run(rule, request) };
    } catch (error) {
      reply = { id, error: error instanceof Error ? error.message : String(error) };
    }
    scope.postMessage(reply);
  });
}

export function runAIWorker(scope: WorkerScope, lookup: RuleLookup, load?: ModelLoader): void {
  listen<SearchRequest, Move>(scope, lookup, async (rule, request) => {
    let note: string | undefined;
    const factory = rule.ais.find(ai => ai.id === request.aiId);
    if (!factory) throw new Error(`未知 AI ${request.aiId}`);
    const ai = factory.create(resolveAiSettings(factory, request.settings), {
      note: text => { note = text; },
      loadModel: id => {
        if (!load || !request.ruleSettings) throw new Error('当前环境无法加载模型。');
        return load(id, rule, request.ruleSettings);
      },
    });
    return { result: await ai.selectMove(request.state, request.player), note };
  });
}

export function runEstimateWorker(scope: WorkerScope, lookup: RuleLookup, load?: ModelLoader): void {
  listen<EstimateRequest, WinRateEstimate>(scope, lookup, async (rule, { state, settings, budget, rngSeed }) => {
    const rng = rngSeed === undefined ? undefined : createRng(rngSeed);
    if (!budget.neural) return { result: estimateWinRateMcts(rule, rule.grid(settings), state, { budget, rng }) };
    const predict = () => {
      if (!load) throw new Error('当前环境无法加载模型。');
      return load(budget.neural!.model, rule, settings);
    };
    return { result: await evaluateNeural(rule, state, budget.neural, budget.timeLimitMs, predict, rng) };
  });
}
