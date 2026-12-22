import type { Move, WinRateEstimate } from '../types';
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

export type Reply<T> = { id: number } & ({ result: T; note?: string } | { error: string });

function listen<Request, Result>(
  scope: WorkerScope,
  lookup: RuleLookup,
  run: (rule: AnyRule, request: Request) => { result: Result; note?: string },
): void {
  scope.addEventListener('message', ({ data }) => {
    const { id, ruleId, request } = data as { id: number; ruleId: string; request: Request };
    let reply: Reply<Result>;
    try {
      const rule = lookup(ruleId);
      if (!rule) throw new Error(`未知规则 ${ruleId}`);
      reply = { id, ...run(rule, request) };
    } catch (error) {
      reply = { id, error: error instanceof Error ? error.message : String(error) };
    }
    scope.postMessage(reply);
  });
}

export function runAIWorker(scope: WorkerScope, lookup: RuleLookup): void {
  listen<SearchRequest, Move>(scope, lookup, (rule, request) => {
    let note: string | undefined;
    const factory = rule.ais.find(ai => ai.id === request.aiId);
    if (!factory) throw new Error(`未知 AI ${request.aiId}`);
    const ai = factory.create(resolveAiSettings(factory, request.settings), { note: text => { note = text; } });
    return { result: ai.selectMove(request.state, request.player), note };
  });
}

export function runEstimateWorker(scope: WorkerScope, lookup: RuleLookup): void {
  listen<EstimateRequest, WinRateEstimate>(scope, lookup, (rule, { state, settings, budget, rngSeed }) => ({
    result: estimateWinRateMcts(rule, rule.grid(settings), state, {
      budget,
      rng: rngSeed === undefined ? undefined : createRng(rngSeed),
    }),
  }));
}
