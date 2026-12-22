import type { Move, Settings, WinRateBudget, WinRateEstimate } from '../types';
import type { AIHost, SearchHandle, SearchRequest } from '../aiHost';
import type { AIFactory } from '../rule';
import { resolveAiSettings } from '../ai';
import { ruleById } from '../rules';
import type { Reply } from './worker';

export interface WorkerChannel {
  send(message: unknown): void;
  listen(handlers: {
    onMessage: (data: unknown) => void;
    onError: (error: unknown) => void;
  }): () => void;
  terminate(): void;
}

interface Options {
  readonly createChannel: () => WorkerChannel;
  readonly ruleId: string;
}

interface Job<Request, Result> {
  id: number;
  request: Request;
  resolve(value: Result | null): void;
  reject(error: unknown): void;
  note?: string;
}

// 每条通道一次只发一份局面。中断同步计算必须终止线程，下一份再按需重建。
class Lane<Request, Result> {
  #queue: Job<Request, Result>[] = [];
  #channel?: WorkerChannel;
  #unsubscribe?: () => void;
  #id = 0;

  constructor(private readonly options: Options) {}

  get pendingCount() { return this.#queue.length; }

  send(request: Request) {
    let job!: Job<Request, Result>;
    const result = new Promise<Result | null>((resolve, reject) => {
      job = { id: ++this.#id, request, resolve, reject };
      this.#queue.push(job);
      if (this.#queue.length === 1) this.#start();
    });
    return {
      result,
      get note() { return job.note; },
      cancel: () => {
        const index = this.#queue.indexOf(job);
        if (index < 0) return;
        this.#queue.splice(index, 1);
        job.resolve(null);
        if (index === 0) {
          this.#close();
          this.#start();
        }
      },
    };
  }

  #start(): void {
    const job = this.#queue[0];
    if (!job) return;
    try {
      if (!this.#channel) {
        const channel = this.#channel = this.options.createChannel();
        this.#unsubscribe = channel.listen({
          onMessage: data => {
            const reply = data as Reply<Result>;
            const active = this.#queue[0];
            if (!active || active.id !== reply.id) return;
            this.#queue.shift();
            if ('error' in reply) active.reject(new Error(reply.error));
            else {
              active.note = reply.note;
              active.resolve(reply.result);
            }
            this.#start();
          },
          onError: error => { if (channel === this.#channel) this.#fail(error); },
        });
      }
      this.#channel.send({ id: job.id, ruleId: this.options.ruleId, request: job.request });
    } catch (error) {
      this.#fail(error);
    }
  }

  #fail(error: unknown): void {
    this.#close();
    this.#queue.shift()?.reject(error);
    this.#start();
  }

  #close(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#channel?.terminate();
    this.#channel = undefined;
  }

  cancelAll(): void {
    if (!this.#queue.length) return;
    this.#close();
    for (const job of this.#queue) job.resolve(null);
    this.#queue = [];
  }

  dispose(): void {
    this.cancelAll();
    this.#close();
  }
}

export class WorkerAIHost implements AIHost {
  #lanes: Lane<SearchRequest, Move>[] = [];
  #pending?: SearchHandle;
  #turns?: InstanceType<typeof MessageChannel>;
  #turn = 0;

  constructor(private readonly options: Options) {}

  get pendingCount() { return Number(!!this.#pending); }

  request(request: SearchRequest): SearchHandle {
    this.cancelAll();
    const rule = ruleById(this.options.ruleId);
    let next = 0;
    const send = (payload: SearchRequest) => (this.#lanes[next++] ??= new Lane(this.options)).send(payload);
    const factory = rule.ais.find(ai => ai.id === request.aiId);
    const task = factory?.local ? this.#local(factory, request, send) : send(request);
    const handle: SearchHandle = {
      get note() { return task.note; },
      result: task.result.finally(() => {
        if (this.#pending === handle) {
          this.#pending = undefined;
          for (const lane of this.#lanes) lane.cancelAll();
        }
      }),
      cancel: () => {
        if (this.#pending !== handle) return;
        this.#pending = undefined;
        task.cancel();
        for (const lane of this.#lanes) lane.cancelAll();
      },
    };
    this.#pending = handle;
    return handle;
  }

  #local(factory: AIFactory, request: SearchRequest, send: (job: SearchRequest) => SearchHandle): SearchHandle {
    let note: string | undefined;
    let cancel!: () => void;
    const result = new Promise<Move | null>((resolve, reject) => {
      const id = ++this.#turn;
      cancel = () => { this.#turn++; resolve(null); };
      const ai = factory.create(resolveAiSettings(factory, request.settings), {
        note: text => { note = text; },
        run: async job => {
          const move = await send(job).result;
          if (!move) throw new Error('搜索已取消');
          return move;
        },
      });
      if (ai.selectMoveAsync) {
        ai.selectMoveAsync(request.state, request.player).then(resolve, reject);
        return;
      }
      // 随机对弈也让出主线程，零间隔时仍能暂停。
      const { port1, port2 } = this.#turns ??= new MessageChannel();
      Object.assign(port1, { onmessage: ({ data }: { data: number }) => {
        if (id !== data || id !== this.#turn) return;
        try { resolve(ai.selectMove(request.state, request.player)); }
        catch (error) { reject(error); }
      } });
      port2.postMessage(id);
    });
    return { result, get note() { return note; }, cancel };
  }

  cancelAll(): void { this.#pending?.cancel(); }

  dispose(): void {
    this.cancelAll();
    this.#turns?.port1.close();
    this.#turns?.port2.close();
    this.#turns = undefined;
    for (const lane of this.#lanes) lane.dispose();
  }
}

export interface EstimateRequest {
  readonly settings: Settings;
  readonly state: unknown;
  readonly budget: WinRateBudget;
  readonly rngSeed?: number;
}

export interface EstimateHandle {
  readonly result: Promise<WinRateEstimate | null>;
  cancel(): void;
}

export interface EstimateHost {
  estimate(request: EstimateRequest): EstimateHandle;
  dispose(): void;
}

export class WorkerEstimateHost extends Lane<EstimateRequest, WinRateEstimate> implements EstimateHost {
  estimate(request: EstimateRequest): EstimateHandle { return this.send(request); }
}
