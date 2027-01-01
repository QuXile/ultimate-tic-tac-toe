import { expect, it } from 'vitest';
import { finishFirst, initialWait, MAX_YIELD_MS, openingWait, serialReview } from './pageSchedule';

it('点建议时只让即将到时的任务收尾，准备中、固定量和逾期任务立即让路', () => {
  expect(finishFirst(100, 500, 559)).toBe(false);
  expect(finishFirst(100, 500, 560)).toBe(true);
  expect(finishFirst(100, 500, 601)).toBe(false);
  expect(finishFirst(0, 500, 495)).toBe(false);
  expect(finishFirst(100, 0, 101)).toBe(false);
});

it('最多四个逻辑核心时依次计算', () => {
  expect(serialReview(4)).toBe(true);
  expect(serialReview(5)).toBe(false);
});

it('隐藏页面不启动新任务，手动请求优先，自动工作和开局评估不会无限等待', () => {
  expect(initialWait(true, false, false, true, true, 32)).toBe('hidden');
  expect(initialWait(false, true, true, false, false, 4)).toBe('thinking');
  expect(initialWait(false, true, true, false, true, 4)).toBeUndefined();
  expect(initialWait(false, true, false, false, false, 2)).toBeUndefined();
  expect(initialWait(false, true, true, true, false, 2)).toBeUndefined();
  expect(openingWait(false, true, 0, 6)).toBe('等待局面分析');
  expect(openingWait(true, true, 0, 4)).toBe('等待棋手');
  expect(openingWait(true, true, MAX_YIELD_MS, 4)).toBe('');
  expect(openingWait(true, true, 0, 12)).toBe('');
});
