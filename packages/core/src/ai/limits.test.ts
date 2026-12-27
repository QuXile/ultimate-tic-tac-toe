import { expect, it } from 'vitest';
import { createRng } from '../rng';
import { gameRule as rule } from '../rules';
import { checkSettings } from '../settings';
import { resolveMctsBudget } from './mcts';
import { MINIMAX_SETTINGS, resolveMinimaxBudget } from './minimax/settings';
import { AI_LEVELS, NORMAL, STRONGEST, SEARCH_MS_MAX, resolveAiSettings } from './util';

it('四档预设固定搜索量，限时档不受隐藏的次数、深度或节点上限影响', () => {
  for (const level of AI_LEVELS) {
    expect(resolveMctsBudget(level)).toEqual({ iterations: level.iterations, timeLimitMs: 0 });
    expect(resolveMinimaxBudget(level)).toEqual({ maxDepth: level.depth, nodeLimit: level.nodeLimit, timeLimitMs: 0 });
  }
  expect(resolveMctsBudget({ budget: 'time', iterations: 100 })).toEqual({ iterations: STRONGEST.iterations, timeLimitMs: 600 });
  expect(resolveMinimaxBudget({ budget: 'time', depth: 2 })).toEqual({ maxDepth: 625, nodeLimit: 0, timeLimitMs: 600 });
  expect(resolveMctsBudget({ budget: 'both', iterations: 500, timeLimitMs: 60 })).toEqual({ iterations: 500, timeLimitMs: 60 });
  expect(resolveMinimaxBudget({ budget: 'work', depth: 10 })).toEqual({ maxDepth: 10, timeLimitMs: 0, nodeLimit: NORMAL.nodeLimit });
  for (const defs of [rule.ais.find(ai => ai.id === 'mcts')!.settings(), MINIMAX_SETTINGS]) {
    for (const budget of ['time', 'work', 'both']) {
      expect(checkSettings(defs, { budget, timeLimitMs: SEARCH_MS_MAX + 1 }).ok).toBe(budget === 'work');
    }
  }
});

it('按面板设置运行的搜索返回合法走法，思考记录属于对应的引擎', () => {
  const s = rule.create(rule.defaults());
  const legal = rule.legal(s, rule.grid(rule.defaults()));
  for (const factory of rule.ais.filter(a => a.id === 'minimax' || a.id === 'mcts')) {
    const notes: string[] = [];
    const settings = resolveAiSettings(factory, { budget: 'work', noteInfo: true, iterations: 100, depth: 4, extra: true });
    expect(settings).not.toHaveProperty('extra');
    const ai = factory.create(settings, { note: text => notes.push(text) }, createRng(7));
    expect(legal).toContainEqual(ai.selectMove(s, rule.current(s)));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(factory.name);
  }
});
