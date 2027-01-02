import { WorkerAIHost, WorkerEstimateHost, WorkerRatingHost, type EstimateHost, type Settings, type WorkerChannel } from '@uttt/core';
import { searchError } from './uiText';

function browserChannel(name: string): WorkerChannel {
  const thread = new Worker(new URL('../workers/search.worker.ts', import.meta.url), { type: 'module', name });
  return {
    send: message => thread.postMessage(message),
    listen({ onMessage, onError }) {
      thread.onmessage = event => onMessage(event.data);
      thread.onerror = event => onError(new Error(searchError(event.message)));
      return () => { thread.onmessage = thread.onerror = null; };
    },
    terminate: () => thread.terminate(),
  };
}

export function createAIHost(ruleId: string): WorkerAIHost {
  return new WorkerAIHost({ ruleId, createChannel: () => browserChannel(`uttt-ai:${ruleId}`) });
}

export function createRatingHost(ruleId: string, settings: Settings): WorkerRatingHost {
  return new WorkerRatingHost({ ruleId, createChannel: () => browserChannel('uttt-rating:' + ruleId) }, settings);
}

// 小核数设备上，公平性和热力图按批次轮流算。棋手、提示和当前局面无需排在它们后面。
const analyses = new Map<string, { host: WorkerEstimateHost; users: number }>();

export function createEstimateHost(ruleId: string, name: string): EstimateHost {
  const create = (role: string) => new WorkerEstimateHost({ ruleId, createChannel: () => browserChannel(`uttt-${role}:${ruleId}`) });
  if (navigator.hardwareConcurrency > 6) return create(name);
  const shared = analyses.get(ruleId) ?? { host: create('analysis'), users: 0 };
  analyses.set(ruleId, shared);
  shared.users++;
  return {
    estimate: request => shared.host.estimate(request),
    dispose() {
      if (--shared.users) return;
      analyses.delete(ruleId);
      shared.host.dispose();
    },
  };
}
