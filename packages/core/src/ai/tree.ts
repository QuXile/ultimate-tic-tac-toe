import { MOVE_BY_CODE, moveCode } from '../grid';
import type { Move, Outcome, Player } from '../types';

const BITS = 14;
const PAGE_SIZE = 1 << BITS;
const MASK = PAGE_SIZE - 1;
export function mctsTreeBytes(nodes: number) {
  return nodes * 20 + Math.min(nodes, PAGE_SIZE) * 4;
}

// 0 是根。remaining 为待展开走法数，负数表示已证明的胜负或和棋。
function page(size: number, root = false) {
  // 仅根的子节点有小数先验，其余只累加 0、0.5 或 1，400 万次内单精度可精确表示。
  const Value = root ? Float64Array : Float32Array;
  const data = new ArrayBuffer(size * (16 + Value.BYTES_PER_ELEMENT));
  return {
    visits: new Uint32Array(data, 0, size),
    first: new Uint32Array(data, size * 4, size),
    next: new Uint32Array(data, size * 8, size),
    remaining: new Int16Array(data, size * 12, size),
    move: new Uint16Array(data, size * 14, size),
    value: new Value(data, size * 16, size),
  };
}

export class SearchTree {
  private readonly pages: ReturnType<typeof page>[];
  private readonly results: Outcome[] = [];
  size = 1;

  constructor(choices: number, private readonly limit: number) {
    const root = page(Math.min(limit, PAGE_SIZE), true);
    root.remaining[0] = choices;
    this.pages = [root];
  }

  private proved(outcome: Outcome) {
    const key = outcome.kind === 'win' ? outcome.winner + 1 : outcome.kind === 'draw' ? 3 : 4;
    this.results[key] = outcome;
    return -key;
  }

  add(parent: number, move: Move, replies: number, proof: Outcome | null): number {
    const id = this.size++;
    if (!(id & MASK)) this.pages.push(page(Math.min(PAGE_SIZE, this.limit - id)));
    const block = this.pages[id >>> BITS]!;
    const i = id & MASK;
    block.move[i] = moveCode(move);
    block.remaining[i] = proof ? this.proved(proof) : replies;
    const p = this.pages[parent >>> BITS]!;
    block.next[i] = p.first[parent & MASK]!;
    p.first[parent & MASK] = id;
    return id;
  }

  private best(parent: number, exploration: number, solve: boolean): number {
    const p = this.pages[parent >>> BITS]!;
    const scale = exploration * Math.sqrt(Math.log(p.visits[parent & MASK]!));
    let best = 0;
    let high = -Infinity;
    for (let id = p.first[parent & MASK]!; id;) {
      const block = this.pages[id >>> BITS]!;
      const i = id & MASK;
      if (!solve || block.remaining[i]! >= 0) {
        const n = block.visits[i]!;
        const score = block.value[i]! / n + scale / Math.sqrt(n);
        // 子节点按展开时间倒序相连，同分取最早展开的一手。
        if (score >= high) {
          best = id;
          high = score;
        }
      }
      id = block.next[i]!;
    }
    return best;
  }

  // 一条必胜着即可确定胜局，判和负则须排除所有其他可能。
  prove(trail: readonly number[], player: Player, result: Outcome) {
    for (let i = trail.length - 1; i >= 0; i--) {
      const parent = i ? trail[i - 1]! : 0;
      const p = this.pages[parent >>> BITS]!;
      const at = parent & MASK;
      if (result.kind !== 'win' || result.winner !== (player ^ (i & 1))) {
        if (p.remaining[at]) return;
        for (let id = p.first[at]!; id;) {
          const block = this.pages[id >>> BITS]!;
          const status = block.remaining[id & MASK]!;
          if (status >= 0) return;
          const proof = this.results[-status]!;
          if (proof.kind !== 'win') result = proof;
          id = block.next[id & MASK]!;
        }
      }
      p.remaining[at] = this.proved(result);
    }
  }

  get byteLength() {
    return this.pages.reduce((bytes, page) => bytes + page.visits.buffer.byteLength, 0);
  }

  get visits() { return this.pages[0]!.visits[0]!; }
  get proof() {
    const status = this.pages[0]!.remaining[0]!;
    return status < 0 ? this.results[-status]! : null;
  }

  descend(path: Move[], trail: number[], exploration: number, solve: boolean) {
    path.length = trail.length = 0;
    let id = 0;
    let block = this.pages[0]!;
    let i = 0;
    while (block.remaining[i] === 0) {
      id = this.best(id, exploration, solve);
      block = this.pages[id >>> BITS]!;
      i = id & MASK;
      path.push(MOVE_BY_CODE[block.move[i]!]!);
      trail.push(id);
    }
    const status = block.remaining[i]!;
    const proof = status < 0 ? this.results[-status] : undefined;
    if (!proof) block.remaining[i] = status - 1;
    return { id, proof, index: status - 1 };
  }

  update(trail: readonly number[], reward: number, prior: number) {
    this.pages[0]!.visits[0]!++;
    for (const id of trail) {
      const block = this.pages[id >>> BITS]!;
      const i = id & MASK;
      block.visits[i]!++;
      block.value[i]! += prior + reward;
      prior = 0;
      reward = 1 - reward;
    }
  }

  choices() {
    const out = [];
    for (let id = this.pages[0]!.first[0]!; id;) {
      const block = this.pages[id >>> BITS]!;
      const i = id & MASK;
      const status = block.remaining[i]!;
      out.push({ move: MOVE_BY_CODE[block.move[i]!]!, value: block.value[i]!,
        visits: block.visits[i]!, outcome: status < 0 ? this.results[-status] : undefined });
      id = block.next[i]!;
    }
    return out.reverse();
  }
}
