import { expect, it } from 'vitest';
import { sideBounds, sideTop, verticalFit } from './placement';

const rail = { top: 76, bottom: 900 };
const button = { top: 780, bottom: 812 };

it('菜单和备注按内容高度选方向，优先使用入口下方的空间', () => {
  expect(verticalFit(button, rail, 82, 6)).toEqual({ flip: false, space: 82 });
  expect(verticalFit(button, rail, 83, 6)).toEqual({ flip: true, space: 698 });
});

it('定位面板切换长短列表时共用放大镜下沿', () => {
  const bounds = sideBounds('bottom', button, rail, { top: 0, bottom: 920 });
  expect(bounds.bottom).toBe(button.bottom);
  for (const height of [260, bounds.bottom - bounds.top]) {
    expect(sideTop('bottom', button, bounds, height) + height).toBe(button.bottom);
  }
});

it('可视区缩小时避让上下边缘，工作区与普通详情分别对齐', () => {
  const bounds = sideBounds('auto', button, rail, { top: 112, bottom: 640 });
  expect(bounds).toEqual({ top: 120, bottom: 632 });
  expect(sideTop('auto', button, bounds, 240)).toBe(392);
  expect(sideTop('workspace', button, bounds, 240)).toBe(120);
  expect(sideTop('auto', { top: 208, bottom: 240 }, bounds, 240)).toBe(202);
});
