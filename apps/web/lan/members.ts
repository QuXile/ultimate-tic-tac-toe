import { randomUUID } from 'node:crypto';
import { RoomError } from './handoff';
import { HOST, MAX_MEMBERS, MAX_NAME, type Member, type Ticket } from './protocol';

interface Connection extends Member {
  token: string;
  seen: number;
  watches: number;
}

export class Members {
  readonly #all = new Map<number, Connection>();
  #next = HOST;
  open = true;

  constructor(private readonly code: string, name: string) {
    this.add(name);
  }

  get list(): Member[] {
    return Array.from(this.#all.values(), ({ id, name, away }) => ({ id, name, away }));
  }

  get(id: number): Connection {
    const member = this.#all.get(id);
    if (!member) throw new RoomError('该成员已离开房间。');
    return member;
  }

  identify(token: string): number {
    for (const member of this.#all.values()) {
      if (member.token === token) return member.id;
    }
    throw new RoomError('你已离开房间或被房主移出。');
  }

  #name(id: number, raw: string): string {
    if (typeof raw !== 'string') throw new RoomError('昵称无效。');
    const custom = raw.trim().replace(/\s+/gu, ' ');
    if ([...custom].length > MAX_NAME || /[\p{Cc}\p{Cf}]/u.test(custom)) {
      throw new RoomError(`昵称最多 ${MAX_NAME} 个字，不能包含换行等特殊字符。`);
    }
    const key = (name: string) => name.normalize('NFKC').toLowerCase();
    const taken = new Set<string>();
    for (const other of this.#all.values()) {
      if (other.id !== id) taken.add(key(other.name));
    }
    if (!custom) {
      if (id === HOST) return '房主';
      let n = id;
      while (taken.has(`棋友 ${n}`)) n++;
      return `棋友 ${n}`;
    }
    const name = key(custom);
    if (name === '你' || name === '我' || (id !== HOST && name === '房主')) throw new RoomError('请换一个昵称。');
    if (taken.has(name)) throw new RoomError('这个昵称已有人使用，请换一个。');
    return custom;
  }

  add(name: string): Ticket {
    if (!this.open) throw new RoomError('房主已暂停新成员加入。');
    if (this.#all.size >= MAX_MEMBERS) throw new RoomError(`房间已满，最多 ${MAX_MEMBERS} 人。`);
    const id = this.#next;
    const token = randomUUID();
    this.#all.set(id, { id, name: this.#name(id, name), token, seen: Date.now(), watches: 0, away: false });
    this.#next++;
    return { id, code: this.code, token };
  }

  rename(id: number, name: string): void {
    this.get(id).name = this.#name(id, name);
  }

  remove(id: number): void {
    this.#all.delete(id);
  }

  check(now: number, away: (id: number) => void, leave: (id: number) => void): void {
    for (const member of this.#all.values()) {
      if (member.watches) continue;
      const elapsed = now - member.seen;
      if (elapsed >= (member.id === HOST ? 30 * 60_000 : 90_000)) {
        leave(member.id);
        if (member.id === HOST) return;
      } else if (!member.away && elapsed >= 5_000) {
        member.away = true;
        away(member.id);
      }
    }
  }
}
