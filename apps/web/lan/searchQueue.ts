import type { AIHost, Move } from '@uttt/core';

type Task = ReturnType<AIHost['request']>;
interface Turn {
  cost: number;
  start(): void;
}

// 队列只控制整手何时开始。每个房间独立持有宿主、随机源、搜索树和模型。
// 混合决策一次取得两条通道，排在它后面的单路请求不能反复抢走空位。
export class RoomSearchQueue {
  readonly #waiting: Turn[] = [];
  #used = 0;
  readonly capacity: number;

  constructor(cores: number) {
    this.capacity = Math.max(2, Math.floor(cores) - 1);
  }

  #pump() {
    while (this.#waiting.length && this.#used + this.#waiting[0]!.cost <= this.capacity) {
      const turn = this.#waiting.shift()!;
      this.#used += turn.cost;
      turn.start();
    }
  }

  attach(host: AIHost): AIHost {
    let current: Task | undefined;
    return {
      request: request => {
        current?.cancel();
        let active: Task | undefined;
        let resolve!: (move: Move | null) => void, reject!: (error: unknown) => void;
        const promise = new Promise<Move | null>((accept, fail) => { resolve = accept; reject = fail; });
        let started = false;
        const turn: Turn = {
          cost: request.aiId === 'dual' ? 2 : 1,
          start() {
            started = true;
            try {
              active = host.request(request);
              active.result.then(resolve, reject);
            } catch (error) { reject(error); }
          },
        };
        const task: Task = {
          get note() { return active?.note; },
          result: promise.finally(() => {
            if (current === task) current = undefined;
            if (started) this.#used -= turn.cost;
            this.#pump();
          }),
          cancel: () => {
            if (current !== task) return;
            current = undefined;
            const index = this.#waiting.indexOf(turn);
            if (index >= 0) this.#waiting.splice(index, 1);
            active?.cancel();
            resolve(null);
          },
        };
        current = task;
        this.#waiting.push(turn);
        this.#pump();
        return task;
      },
      dispose() {
        current?.cancel();
        host.dispose();
      },
    };
  }
}
