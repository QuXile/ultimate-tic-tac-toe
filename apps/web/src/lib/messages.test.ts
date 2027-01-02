import { expect, it } from 'vitest';
import { acknowledge, record, report, syncAlerts, type Problem } from './messages';

const seat: Problem = { source: 0, kind: 'warning', text: '先手不可用' };
const other: Problem = { source: 1, kind: 'warning', text: '后手不可用' };
const save: Problem = { source: 'save', kind: 'error', text: '进度未保存' };

it('严重问题优先，同级不抢占，确认后仍可处理，恢复后再次出现重新提醒', () => {
  const { pending } = syncAlerts([], [seat, other, save]);
  expect(pending).toEqual([save, seat, other]);
  const read = acknowledge(pending, save);
  expect(read.find(item => !item.acknowledged)).toBe(seat);
  expect(syncAlerts(read, [other, seat, save]).pending).toBe(read);
  const cleared = syncAlerts(read, [other, seat]);
  expect(cleared.resolved).toMatchObject([{ source: 'save', acknowledged: true }]);
  expect(syncAlerts(cleared.pending, [save]).pending).toEqual([save]);
  expect(syncAlerts(read, [{ ...save, detail: '空间不足' }]).pending[0]?.acknowledged).toBeFalsy();
});

it('一次性警告合并计次，知道后归档，处理另一项不会清掉状态提醒', () => {
  const skipped = { kind: 'warning', text: '跳过 1 份' } as const;
  const items = report(report([seat], skipped), skipped);
  expect(items).toMatchObject([seat, { count: 2 }]);
  expect(acknowledge(items, items[1]!)).toEqual([seat]);
  const recent = record([], items[1]!);
  expect(recent[0]).toMatchObject({ count: 2, resolved: false });
  expect(record(recent, seat)[0]?.resolved).toBe(true);
});

it('普通消息只保留最近 20 条，备注和执子身份不进入记录', () => {
  let recent = record([], { kind: 'notice', text: '旧记录' });
  for (let i = 1; i <= 20; i++) recent = record(recent, { kind: 'notice', text: String(i) });
  expect(recent).toHaveLength(20);
  expect(record(recent, { kind: 'notice', text: '20' })[0]?.count).toBe(2);
  expect(record(recent, { kind: 'notice', text: '备注', step: 3, player: 0 })).toBe(recent);
  expect(record(recent, { kind: 'notice', text: '执子', player: 1 })).toBe(recent);
});
