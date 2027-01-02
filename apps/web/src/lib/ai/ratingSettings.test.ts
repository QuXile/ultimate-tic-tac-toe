import { expect, it } from 'vitest';
import { availableModels, withDefaults } from '@uttt/core';
import {
  analysisFields, methodFields, canDeepen, canRecheck, checkedRating, displayFields, distanceGoal, hasSteps, hintTime, oddsMode, oddsPatch,
  ratingDefaults, ratingOptions, ratingPolicy, ratingTime, savedRating,
} from './ratingSettings';

it('默认终局后显示评级，胜率平分和棋并优先采用精确解，自动深入默认关闭', () => {
  expect(savedRating({}).values).toEqual(ratingDefaults);
  expect(distanceGoal({})).toBe('steps');
  expect(ratingDefaults).toMatchObject({
    auto: 'each', mcts: 'auto', autoDeepen: 'off', visibility: 'end', rates: true, splitDraw: true, exactRates: true,
    board: 'key', boardCurrent: true, boardHover: true, banStyle: 'hatch', candidateStyle: 'score', showBlindSpots: true,
  });
  const separate = { ...ratingDefaults, ...oddsPatch('separate') };
  expect(oddsMode(ratingDefaults)).toBe('split');
  expect(oddsMode(separate)).toBe('separate');
  const hidden = { ...separate, ...oddsPatch('off') };
  expect(oddsMode(hidden)).toBe('off');
  expect(hidden).toMatchObject({ splitDraw: false, exactRates: true, visibility: 'end' });
});

it('双标默认开启，保留旧版显示偏好，并以新开关为准', () => {
  expect(ratingDefaults['bothMarks']).toBe(true);
  expect(savedRating({ markMode: 'both' }).values['bothMarks']).toBe(true);
  expect(savedRating({ markMode: 'single' }).values['bothMarks']).toBe(false);
  expect(savedRating({ markMode: 'both', bothMarks: false }).values['bothMarks']).toBe(false);
  const saved = { bothMarks: false, candidateStyle: 'grade', exactRates: false, rates: false };
  expect(savedRating(saved).values).toMatchObject(saved);
});

it('显示偏好单独保存和重置，切换双标和 AI 盲点不改变计算和评级参数', () => {
  const method = { engine: 'gnn', gnn: 'test', exploration: .5, mcts: 'classic' };
  const analysis = { goal: 'off', auto: 'end', stepMs: 120, mode: 'value' };
  const display = {
    visibility: 'off', rates: false, exactRates: false, bothMarks: false,
    boardCurrent: false, boardHover: false, banStyle: 'icons', candidateStyle: 'grade', showBlindSpots: false,
  };
  const current = savedRating({ ...method, ...analysis, ...display }).values;
  expect(checkedRating({ ...current, ...withDefaults(analysisFields, {}) }).values)
    .toEqual({ ...ratingDefaults, ...method, ...display });
  expect(checkedRating({ ...current, ...withDefaults(methodFields, {}) }).values)
    .toEqual({ ...ratingDefaults, ...analysis, ...display });
  const reset = checkedRating({ ...current, ...withDefaults(displayFields, {}) }).values;
  expect(reset).toEqual({ ...ratingDefaults, ...method, ...analysis });
  const models = availableModels({}, []);
  expect(ratingOptions(current, models)).toEqual(ratingOptions(reset, models));
  expect(ratingPolicy(current)).toEqual(ratingPolicy(reset));
});

it('重置分析保留单次建议上限，仅按总用时分配时显示并校验该项', () => {
  const saved = savedRating({ limit: 'total', hintMs: 1250 }).values;
  expect(hintTime.visibleWhen?.(saved)).toBe(true);
  expect(checkedRating({ ...saved, hintMs: 49 }).ok).toBe(false);
  const reset = checkedRating({ ...saved, ...withDefaults(analysisFields, {}) }).values;
  expect(reset).toEqual({ ...ratingDefaults, hintMs: 1250 });
  expect(hintTime.visibleWhen?.(reset)).toBe(false);
});

it('旧设置保持已关闭的显示和求解，不扩大棋盘标记范围，删除已停用的选项', () => {
  const hidden = savedRating({ history: false, live: true, board: 'hover', rates: false, trialRates: true,
    prove: false, goal: 'steps', reversal: 9, idleSec: 0, preferProof: false }).values;
  expect(hidden).toMatchObject({ visibility: 'off', board: 'off', rates: false, goal: 'off', idleSec: 30, exactRates: false });
  expect(Object.keys(hidden).sort()).toEqual(Object.keys(ratingDefaults).sort());
  expect(savedRating({ live: true, board: 'last' }).values)
    .toMatchObject({ visibility: 'always', board: 'off', boardCurrent: true, boardHover: false });
  expect(hidden).toMatchObject({ boardCurrent: false, boardHover: true });
  expect(savedRating({ visibility: 'always', board: 'off' }).values)
    .toMatchObject({ board: 'off', boardCurrent: false, boardHover: false });
  const hovering = checkedRating({ board: 'off', boardCurrent: false, boardHover: true }).values;
  expect(savedRating(hovering).values).toEqual(hovering);
  expect(savedRating({ live: false, board: 'all', trialRates: false }).values)
    .toMatchObject({ visibility: 'end', board: 'all', rates: true });
  const current = checkedRating({ visibility: 'off', autoDeepen: 'end', exactRates: false, splitDraw: false }).values;
  expect(savedRating(current).values).toEqual(current);
  const retired = savedRating({ mcts: 'removed', rates: false, auto: 'invalid', history: false });
  expect(retired.ok).toBe(true);
  expect(retired.values).toMatchObject({ mcts: 'auto', rates: false, auto: 'off', visibility: 'off' });
});

it('只继承原已启用的同范围后台任务，避免扩大求解目标或意外追加 AI 复查', () => {
  const old = { continuous: true, idle: 'branch', idleAI: true, idleProof: true, idleGoal: 'follow', idleWhen: 'always' };
  const migrated = (overrides = {}) => savedRating({ ...old, ...overrides }).values['autoDeepen'];
  expect(migrated()).toBe('paused');
  expect(migrated({ idleWhen: 'end' })).toBe('end');
  for (const patch of [{ continuous: false }, { idle: 'current' }, { idle: 'off' }, { idleAI: false },
    { idleProof: false }, { idleGoal: 'outcome' }, { idleFactor: '4' }]) expect(migrated(patch)).toBe('off');
  expect(migrated({ engine: 'gnn', mode: 'value', idleAI: false })).toBe('paused');
});

it('强度预设不覆盖评估方法和求解目标，直接预测仅在开启精确求解后可深入', () => {
  expect(ratingTime.map(x => x.key)).toEqual(['limit', 'stepMs', 'totalSec', 'proofNodes']);
  const { values } = checkedRating({ goal: 'off', engine: 'gnn', mode: 'value' });
  expect(hasSteps(values) || canDeepen(values)).toBe(false);
  const proof = { ...values, goal: 'full' };
  expect(canRecheck(proof)).toBe(false);
  expect(canDeepen(proof)).toBe(true);
  expect(distanceGoal(proof)).toBe('full');
  expect(canRecheck({ ...values, mode: 'puct' })).toBe(true);
});
