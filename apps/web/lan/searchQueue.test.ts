import { expect, it } from 'vitest';
import { asBoardId, asCellId, gameRule, type AIHost, type Move } from '@uttt/core';
import { RoomSearchQueue } from './searchQueue';

const move = { board: asBoardId(2), cell: asCellId(5) };
const single = { player: 0, settings: {}, aiId: 'mcts', state: gameRule.create(gameRule.defaults()) } as const;

function rooms(cores: number) {
  const queue = new RoomSearchQueue(cores);
  const started: string[] = [], cancelled: string[] = [], released: string[] = [];
  const finish = new Map<string, () => void>();
  function open(id: string): AIHost {
    return queue.attach({
      request({ aiId }) {
        started.push(id);
        if (aiId === 'error') throw Error('启动失败');
        const result = new Promise<Move>(resolve => finish.set(id, () => resolve(move)));
        return { result, note: id, cancel: () => cancelled.push(id) };
      },
      dispose() { released.push(id); },
    });
  }
  return { started, finish, cancelled, released, open };
}

it('双核时按房间的请求顺序轮候，备注各自独立', async () => {
  const { open, started, finish } = rooms(2);
  const a = open('A').request(single), b = open('B').request(single), c = open('C').request(single);
  expect(started).toEqual(['A']);
  finish.get('A')!();
  expect(await a.result).toEqual(move);
  expect(started).toEqual(['A', 'B']);
  expect(b.note).toBe('B');
  finish.get('B')!();
  await b.result;
  expect(started).toEqual(['A', 'B', 'C']);
  finish.get('C')!();
  await c.result;
  expect([a.note, b.note, c.note]).toEqual(['A', 'B', 'C']);
});

it('排队中退出不启动线程，搜索中换座取消旧任务，迟到结果不占用新回合', async () => {
  const { open, started, cancelled, released, finish } = rooms(1);
  const a = open('A'), b = open('B');
  const first = a.request(single), old = finish.get('A')!;
  const queued = b.request(single);
  b.dispose();
  const next = a.request(single);
  expect(await queued.result).toBeNull();
  expect(await first.result).toBeNull();
  expect(started).toEqual(['A', 'A']);
  expect(cancelled).toEqual(['A']);
  expect(released).toEqual(['B']);
  old();
  finish.get('A')!();
  expect(await next.result).toEqual(move);
});

it('启动异常也归还位置', async () => {
  const { open, finish, started } = rooms(2);
  const bad = open('A').request({ ...single, aiId: 'error' });
  const queued = open('B').request(single);
  expect(started).toEqual(['A']);
  await expect(bad.result).rejects.toThrow('启动失败');
  expect(started).toEqual(['A', 'B']);
  finish.get('B')!();
  expect(await queued.result).toEqual(move);
});
