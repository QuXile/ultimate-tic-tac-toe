import { ratingTask, type RatingRequest } from '../ai/review';
import { searchControl } from '../ai/util';
import { enableSearch } from '../ai/wasm';
import type { Move, WinRateEstimate } from '../types';
import type { SearchRequest } from '../rule';
import { ruleById } from '../rules';
import { chooseMove, evaluatePosition, type EstimateRequest, type ModelLoader } from '../ai/tasks';

export interface WorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type Reply<T> = { id: number } & ({ result: T; note?: string } | { error: string });

interface Task {
  id: number;
  owner?: number;
  ruleId: string;
  request: SearchRequest | EstimateRequest | RatingRequest;
  stop?: Int32Array;
}

export function runSearchWorker(scope: WorkerScope, load?: ModelLoader): void {
  enableSearch();
  let identity = '';
  let cache = {};
  scope.addEventListener('message', async ({ data }) => {
    const { id, owner, ruleId, request, stop } = data as Task;
    searchControl.stop = stop;
    let reply: Reply<Move | WinRateEstimate | Awaited<ReturnType<typeof ratingTask>>>;
    try {
      searchControl.check();
      const rule = ruleById(ruleId);
      if ('aiId' in request) {
        let note: string | undefined;
        const key = JSON.stringify([owner, ruleId, request.aiId, request.player, request.settings, request.ruleSettings]);
        if (key !== identity) cache = {};
        identity = key;
        const result = await chooseMove(rule, request, { cache, note: text => { note = text; } }, load);
        reply = { id, result, note };
      } else {
        identity = '';
        reply = { id, result: 'rating' in request ? await ratingTask(request, load) : await evaluatePosition(rule, request, load) };
      }
    } catch (error) {
      identity = '';
      reply = { id, error: error instanceof Error ? error.message : String(error) };
    }
    if (searchControl.cancelled) identity = '';
    searchControl.stop = undefined;
    scope.postMessage(reply);
  });
}
