import { WorkerAIHost, WorkerEstimateHost, type WorkerChannel } from '@uttt/core';

function browserChannel(thread: Worker): WorkerChannel {
  return {
    send: message => thread.postMessage(message),
    listen({ onMessage, onError }) {
      thread.onmessage = event => onMessage(event.data);
      thread.onerror = event => onError(new Error(event.message || 'AI 运行出错。'));
      return () => { thread.onmessage = thread.onerror = null; };
    },
    terminate: () => thread.terminate(),
  };
}

export function createAIHost(ruleId: string): WorkerAIHost {
  return new WorkerAIHost({
    ruleId,
    createChannel: () => browserChannel(new Worker(new URL('../workers/ai.worker.ts', import.meta.url), {
      type: 'module', name: `uttt-ai:${ruleId}`,
    })),
  });
}

export function createEstimateHost(ruleId: string, name = 'estimate'): WorkerEstimateHost {
  return new WorkerEstimateHost({
    ruleId,
    createChannel: () => browserChannel(new Worker(new URL('../workers/estimate.worker.ts', import.meta.url), {
      type: 'module', name: `uttt-${name}:${ruleId}`,
    })),
  });
}
