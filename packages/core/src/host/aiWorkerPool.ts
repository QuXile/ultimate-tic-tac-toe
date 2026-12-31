import { WorkerAIHost, type WorkerChannel } from './workerHost';

interface Client {
  id: number;
  handlers?: Parameters<WorkerChannel['listen']>[0];
  slot?: Slot;
}

interface Slot {
  channel: WorkerChannel;
  client: Client;
  detach: () => void;
}

// 棋手只在任务完成后才让出线程。优先复用自己的树，达到上限后再借出最久未用的线程。
// 不用于需要单独预加载模型的分析宿主。房间关闭和超时取消时仅释放自己仍占有的线程。
export class AIWorkerPool {
  readonly #idle = new Set<Slot>();
  readonly #waiting = new Map<Client, unknown>();
  #size = 0;
  #serial = 0;

  constructor(private readonly capacity: number, private readonly create: () => WorkerChannel) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw Error('搜索线程数无效。');
  }

  host(ruleId: string) {
    return new WorkerAIHost({ ruleId, createChannel: () => this.#attach() });
  }

  #attach(): WorkerChannel {
    const client: Client = { id: ++this.#serial };
    return {
      listen(handlers) {
        client.handlers = handlers;
        return () => { client.handlers = undefined; };
      },
      send: data => {
        this.#waiting.set(client, data);
        this.#drain();
      },
      terminate: () => {
        this.#waiting.delete(client);
        const slot = client.slot;
        if (!slot) return;
        this.#idle.delete(slot);
        client.slot = undefined;
        slot.detach();
        slot.channel.terminate();
        this.#size--;
        this.#drain();
      },
    };
  }

  #open(client: Client): Slot {
    const channel = this.create();
    const slot: Slot = { channel, client, detach: () => {} };
    try {
      slot.detach = channel.listen({
        onMessage: data => {
          if (slot.client.slot !== slot) return;
          this.#idle.add(slot);
          slot.client.handlers?.onMessage(data);
          this.#drain();
        },
        onError: error => {
          if (slot.client.slot === slot) slot.client.handlers?.onError(error);
        },
      });
    } catch (error) {
      channel.terminate();
      throw error;
    }
    this.#size++;
    return slot;
  }

  #drain() {
    // 整手排队由上层负责。刚取消的任务可能仍在退出，等它交还线程后再发下一项。
    while (this.#waiting.size && (this.#idle.size || this.#size < this.capacity)) {
      const [client, data] = this.#waiting.entries().next().value!;
      this.#waiting.delete(client);
      try {
        const slot = client.slot ?? (this.#size < this.capacity ? this.#open(client) : this.#idle.values().next().value!);
        this.#idle.delete(slot);
        slot.client.slot = undefined;
        slot.client = client;
        client.slot = slot;
        slot.channel.send({ ...data as object, owner: client.id });
      } catch (error) {
        client.handlers?.onError(error);
      }
    }
  }
}
