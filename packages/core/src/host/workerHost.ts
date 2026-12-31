import { MARKS, REQUEST_WORDS, writePosition, type Position } from '../engine';
import { representativeOf } from '../mechanics/symmetry';
import { ratingIds, type RatingRequest, type SolverReply } from '../ai/review';
import { combineRatings, refineAnalysis, retainProofs, type RatingAnalysis, type RatingOptions, type Proof, type Estimates, type ProofGoal, type ProofSeed } from '../review';
import type { Move, Settings, WinRateEstimate } from '../types';
import type { AIHost, SearchHandle, SearchRequest } from '../aiHost';
import type { AnyRule } from '../rule';
import { chooseMove, type EstimateRequest } from '../ai/tasks';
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

// 一条通道最多运行一项任务。支持共享内存时先等内核退栈，超时才销毁线程。
class Lane<Request, Result> {
  #queue: Job<Request, Result>[] = [];
  #channel?: WorkerChannel;
  #stop?: Int32Array;
  #draining = 0;
  #unsubscribe?: () => void;
  #idle?: ReturnType<typeof setTimeout>;
  #id = 0;

  constructor(private readonly options: Options) {}

  get pendingCount() { return this.#queue.length; }
  get connected() { return !!this.#channel && !this.#draining; }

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
        if (index === 0) this.#interrupt(job.id);
      },
    };
  }

  #interrupt(id: number) {
    if (this.#draining) return;
    if (this.#stop) {
      Atomics.store(this.#stop, 0, 1);
      this.#draining = id;
      this.#idle = setTimeout(() => { this.#close(); this.#start(); }, 500);
    } else {
      this.#close();
      this.#start();
    }
  }

  #start(): void {
    if (this.#draining) return;
    clearTimeout(this.#idle);
    const job = this.#queue[0];
    if (!job) {
      // 搜索结束后短暂复用查表与模型。长时间空闲则连同线性内存一起释放。
      if (this.#channel) this.#idle = setTimeout(() => this.#close(), 60_000);
      return;
    }
    try {
      if (!this.#channel) {
        const channel = this.#channel = this.options.createChannel();
        if (typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated !== false) {
          this.#stop = new Int32Array(new SharedArrayBuffer(4));
        }
        this.#unsubscribe = channel.listen({
          onMessage: data => {
            if (channel !== this.#channel) return;
            const reply = data as Reply<Result>;
            if (this.#draining && reply.id === this.#draining) {
              this.#draining = 0;
              this.#start();
              return;
            }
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
      if (this.#stop) Atomics.store(this.#stop, 0, 0);
      this.#channel.send({ id: job.id, ruleId: this.options.ruleId, request: job.request, stop: this.#stop });
    } catch (error) {
      this.#fail(error);
    }
  }

  #fail(error: unknown): void {
    if (!this.#draining) this.#queue.shift()?.reject(error);
    this.#close();
    this.#start();
  }

  #close(): void {
    clearTimeout(this.#idle);
    this.#idle = undefined;
    this.#draining = 0;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    if (this.#stop) Atomics.store(this.#stop, 0, 1);
    this.#stop = undefined;
    this.#channel?.terminate();
    this.#channel = undefined;
  }

  cancelAll(): void {
    if (!this.#queue.length) return;
    const id = this.#queue[0]!.id;
    for (const job of this.#queue) job.resolve(null);
    this.#queue = [];
    this.#interrupt(id);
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
    // 两个座位各自保留搜索树，混合决策再并行使用第二条通道。
    let next = request.player * 2;
    const send = (payload: SearchRequest) => (this.#lanes[next++] ??= new Lane(this.options)).send(payload);
    const factory = rule.ais.find(ai => ai.id === request.aiId);
    const task = factory?.local ? this.#local(rule, request, send) : send(request);
    const handle: SearchHandle = {
      get note() { return task.note; },
      result: task.result.finally(() => {
        if (this.#pending === handle) {
          this.#pending = undefined;
          for (const lane of this.#lanes) lane?.cancelAll();
        }
      }),
      cancel: () => {
        if (this.#pending !== handle) return;
        this.#pending = undefined;
        task.cancel();
        for (const lane of this.#lanes) lane?.cancelAll();
      },
    };
    this.#pending = handle;
    return handle;
  }

  #local(rule: AnyRule, request: SearchRequest, send: (job: SearchRequest) => SearchHandle): SearchHandle {
    let note: string | undefined;
    let cancel!: () => void;
    const result = new Promise<Move | null>((resolve, reject) => {
      const id = ++this.#turn;
      cancel = () => { this.#turn++; resolve(null); };
      const move = chooseMove(rule, request, {
        note: text => { note = text; },
        run: async job => {
          const move = await send(job).result;
          if (!move) throw new Error('搜索已取消');
          return move;
        },
      });
      if (move instanceof Promise) {
        move.then(resolve, reject);
        return;
      }
      // 随机对弈也让出主线程，零间隔时仍能暂停。
      const { port1, port2 } = this.#turns ??= new MessageChannel();
      Object.assign(port1, { onmessage: ({ data }: { data: number }) => {
        if (id !== data || id !== this.#turn) return;
        resolve(move);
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
    for (const lane of this.#lanes) lane?.dispose();
  }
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

// 两路分别拥有搜索内存。用同一个绝对截止时间，排队、跨线程传递都算在内。
export class WorkerRatingHost {
  readonly #solver: Lane<RatingRequest, SolverReply | true>;
  readonly #trails = new Map<string, Uint8Array>();
  #trailBytes = 0;
  readonly #estimator: Lane<RatingRequest, Estimates | true>;
  #model?: string;
  #epoch = 0;

  constructor(options: Options, readonly settings: Settings) {
    this.#solver = new Lane(options);
    this.#estimator = new Lane(options);
  }

  async prepare({ method, proofNodes }: RatingOptions, proofOnly = false) {
    const epoch = this.#epoch;
    const model = method.engine === 'gnn' ? method.model : undefined;
    const estimate = !proofOnly && (!this.#estimator.connected || model !== this.#model);
    const prove = proofNodes && !this.#solver.connected;
    if (!estimate && !prove) return;
    const ready = { rating: 'prepare', settings: this.settings } as const;
    await Promise.all([
      estimate && this.#estimator.send({ ...ready, model }).result,
      prove && this.#solver.send(ready).result,
    ]);
    if (epoch !== this.#epoch) throw Error('分析已取消。');
    if (estimate) this.#model = model;
  }

  // 线程长时间空闲会释放。只在本机保留约 8 MiB 的未完成路径，按完整规则、局面和落点恢复。
  async extend(state: Position, { id, low, high, steps }: ProofSeed, goal: ProofGoal, ms: number): Promise<Proof | null> {
    const epoch = this.#epoch;
    const input = new Int32Array(REQUEST_WORDS);
    writePosition(input, state);
    // 与原生根搜索一致，前三手旋转或镜像等价的候选共用进度。
    const root = state.ply < 3 ? representativeOf(state, id) : id;
    const key = root + '/' + input.subarray(0, MARKS + state.cells.length).join();
    const candidate = { id, low, high, steps, trail: this.#trails.get(key) };
    const result = await this.#solver.send({ rating: 'extend', state, candidate, goal, ms }).result;
    if (epoch !== this.#epoch || !result || result === true) return null;
    const { trail, ...proof } = result;
    this.#forget(key);
    if (trail) {
      this.#trails.set(key, trail);
      this.#trailBytes += trail.length + 2 * key.length;
      while (this.#trailBytes > 8 * 1024 * 1024) this.#forget(this.#trails.keys().next().value!);
    }
    return proof;
  }

  #forget(key: string) {
    const old = this.#trails.get(key);
    if (!old) return;
    this.#trails.delete(key);
    this.#trailBytes -= old.length + 2 * key.length;
  }

  recheck(state: Position, { method, goal }: RatingOptions, previous: RatingAnalysis, units: number, ms: number) {
    const epoch = this.#epoch;
    const distances = goal !== 'outcome';
    const task = this.#estimator.send({
      rating: 'estimate', state, method, distances, settings: this.settings, recheck: units,
      until: performance.timeOrigin + performance.now() + ms,
    });
    const result = task.result.then(next => {
      if (epoch !== this.#epoch || !next || next === true) return null;
      // 只接受整轮同强度的复查。超时仍能留下引导搜索新发现的直接证明。
      if (next.units !== units || previous.choices.some(c => next.values[c.id]?.second === undefined)) {
        return refineAnalysis(previous, {
          nodes: 0, bounds: next.proven?.map(([v, d]) => [v, v, distances ? d : undefined]) ?? [],
        });
      }
      const ids = previous.choices.map(({ id, weak, impressions }) => {
        if (weak !== undefined) Object.assign(next.values[id]!, { weak, impressions });
        return id;
      });
      const update = combineRatings(ids, undefined, next, 0, distances);
      return retainProofs({ ...previous, equivalent: update.equivalent, choices: update.choices, units }, previous);
    });
    return { result, cancel: task.cancel };
  }

  async analyze(state: Position, { method, proofNodes, share, goal }: RatingOptions, ms: number, proofOnly = false,
    onEstimating?: (active: boolean) => void) {
    const epoch = this.#epoch;
    const distances = goal !== 'outcome';
    const start = performance.now(), origin = performance.timeOrigin + start;
    const ids = ratingIds(state);
    const solve = async () => {
      if (!proofNodes) return;
      const result = await this.#solver.send({
        rating: 'prove', state, nodes: proofNodes, goal, until: ms ? origin + ms * (proofOnly ? 1 : share || 1) : 0,
      }).result;
      if (!result || result === true) throw Error('分析已取消。');
      return result;
    };
    const estimate = async (): Promise<Estimates> => {
      if (epoch !== this.#epoch) throw Error('分析已取消。');
      if (proofOnly) return { values: [], units: 0, weakUnits: 0 };
      // 串行只分配时间。求解完成也要提供独立、同一轮的 AI 估分。
      onEstimating?.(true);
      try {
        const result = await this.#estimator.send({
          rating: 'estimate', state, method, distances, settings: this.settings, until: ms ? origin + ms : 0,
        }).result;
        if (!result || result === true) throw Error('分析已取消。');
        return result;
      } finally {
        onEstimating?.(false);
      }
    };
    const proof = solve();
    const [bounds, estimates] = await Promise.all([proof, share ? proof.then(estimate) : estimate()]);
    if (epoch !== this.#epoch) throw Error('分析已取消。');
    const result = combineRatings(ids, bounds, estimates, performance.now() - start, distances);
    if (bounds?.timedOut && share && !proofOnly) {
      result.proofStop = 'share';
      result.timedOut = estimates.stop === 'time';
    } else if (bounds && !bounds.timedOut && bounds.nodes >= proofNodes) result.proofStop = 'nodes';
    return result;
  }

  // 暂停或让前台插队只中止当前请求。已有路径与可复用的线程留到本局结束。
  cancel() {
    this.#epoch++;
    this.#solver.cancelAll();
    this.#estimator.cancelAll();
  }

  dispose() {
    this.#epoch++;
    this.#solver.dispose();
    this.#estimator.dispose();
    this.#trails.clear();
    this.#trailBytes = 0;
  }
}
