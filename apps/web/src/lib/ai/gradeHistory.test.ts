import { expect, it } from 'vitest';
import { compareGrade, GradeHistory, type GradeSnapshot } from './gradeHistory';

const original: GradeSnapshot = {
  line: '0-0', revision: {}, action: 'initial', grade: 'good',
};
const revised: GradeSnapshot = { ...original, grade: 'best' };

it('同一父局面切换实着只恢复原分支的改判，换谱或换计算结果后不沿用', () => {
  const history = new GradeHistory(), levels = {};
  const other = { ...original, line: '0-1' };
  history.update(levels, '1', [original]);
  const change = history.update(levels, '1', [revised])[0];
  expect(change).toEqual({ from: 'good', to: 'best', source: 'initial' });
  expect(history.update(levels, '2', [other])[0]).toBeUndefined();
  expect(history.update(levels, '1', [revised])[0]).toBe(change);
  history.update(levels, '2', [other]);
  expect(history.update(levels, '1', [{ ...revised, revision: {} }])[0]).toBeUndefined();
  history.update(levels, '1', [original]);
  history.update(levels, '2', [other]);
  expect(history.update({}, '1', [original])[0]).toBeUndefined();
});

it('特殊评级与普通评级共用同一条改判记录，只保存最近一次变化', () => {
  const history = new GradeHistory(), levels = {};
  const critical = { ...revised, grade: 'critical' } as const;
  const brilliant = { ...revised, grade: 'brilliant', revision: {}, action: 'check' } as const;
  history.update(levels, '1', [critical]);
  expect(history.update(levels, '1', [brilliant])[0]).toEqual({ from: 'critical', to: 'brilliant', source: 'check' });
  const latest = { ...original, revision: {}, action: 'refresh' } as const;
  expect(history.update(levels, '1', [latest])[0]).toEqual({ from: 'brilliant', to: 'good', source: 'refresh' });
});

it('只跟踪同一路径的 AI 改判，补求解与同档复查均保留上一次变化的来源', () => {
  expect(compareGrade(undefined, revised).change).toBeUndefined();
  expect(compareGrade(original, { ...revised, line: '0-1' }).change).toBeUndefined();
  const after = compareGrade(original, { ...revised, revision: {}, action: 'check' });
  expect(after.change).toEqual({ from: 'good', to: 'best', source: 'check' });
  const moreProof = compareGrade(after, { ...revised, revision: {} });
  expect(moreProof.change).toBe(after.change);
  expect(compareGrade(moreProof, { ...original, action: 'refresh' }).change)
    .toEqual({ from: 'best', to: 'good', source: 'refresh' });
});
