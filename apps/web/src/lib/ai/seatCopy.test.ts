import { expect, it } from 'vitest';
import { availableModels, gameRule, type AISeat, type Seat } from '@uttt/core';
import { seatCopy } from './seatCopy';

const models = availableModels(gameRule.defaults(), []);
const human: Seat = { kind: 'human' };

it('复制到另一席保留经典模拟和记录选项，不能从人类或缺失模型复制', () => {
  const ai: AISeat = { kind: 'ai', aiId: 'mcts', settings: { strategy: 'classic', iterations: 700, noteInfo: true } };
  const copy = seatCopy(ai, human, models)!;
  expect(copy.seat).toEqual(ai);
  expect(copy.seat.settings).not.toBe(ai.settings);
  expect(copy.same).toBe(false);
  expect(seatCopy(copy.seat, ai, models)?.same).toBe(true);
  expect(seatCopy(human, ai, models)).toBeNull();
  expect(seatCopy({ ...ai, aiId: 'gnn', settings: { model: 'missing' } }, human, models)).toBeNull();
});

it('自定义规则不能复制不适用的 Minimax，但可直接复制自动优化的 MCTS', () => {
  const list = availableModels({ ...gameRule.defaults(), limit: 17 }, []);
  const ai: AISeat = { kind: 'ai', aiId: 'minimax', settings: {} };
  expect(seatCopy(ai, human, list)).toBeNull();
  const mcts = { ...ai, aiId: 'mcts', settings: { strategy: 'auto' } };
  expect(seatCopy(mcts, human, list)).toMatchObject({ seat: mcts, trial: undefined });
});

it('复制试用模型前确认，接收方已用相同模型时允许只更新参数', () => {
  const list = { ...models, available: [{ id: 'experimental', name: '试验模型', heads: 'dual' as const, verified: false }] };
  const ai: AISeat = { kind: 'ai', aiId: 'gnn', settings: { model: 'experimental', visits: 384 } };
  expect(seatCopy(ai, human, list)?.trial).toBe('试验模型');
  const previous = { ...ai, settings: { ...ai.settings, visits: 132 } };
  expect(seatCopy(ai, previous, list)).toMatchObject({ trial: undefined, same: false });
});
