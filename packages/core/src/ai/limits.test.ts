import { expect, it } from 'vitest';
import { createRng } from '../rng';
import { RULES } from '../rules';
import { checkSettings } from '../settings';
import { MCTS_SETTINGS, resolveMctsBudget } from './mcts';
import { MINIMAX_SETTINGS, resolveMinimaxBudget } from './minimax/settings';
import { NORMAL, SEARCH_MS_MAX, resolveAiSettings } from './util';

it('自动档不受隐藏的次数或深度限制，手动档只读取选中的上限', () => {
  expect(resolveMctsBudget({ iterations: 100 })).toEqual({ iterations: 4_000_000, timeLimitMs: NORMAL.ms });
  expect(resolveMinimaxBudget({ depth: 2 })).toEqual({ maxDepth: 625, timeLimitMs: NORMAL.ms });
  expect(resolveMctsBudget({ budget: 'both', iterations: 500, timeLimitMs: 60 })).toEqual({ iterations: 500, timeLimitMs: 60 });
  expect(resolveMinimaxBudget({ budget: 'work', depth: 10 })).toEqual({ maxDepth: 10, timeLimitMs: 0 });
  for (const defs of [MCTS_SETTINGS, MINIMAX_SETTINGS]) {
    for (const budget of ['time', 'work', 'both']) {
      expect(checkSettings(defs, { budget, timeLimitMs: SEARCH_MS_MAX + 1 }).ok).toBe(budget === 'work');
    }
  }
});

it('按面板设置运行的搜索返回合法走法，思考记录属于对应的引擎', () => {
  for (const rule of RULES) {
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
  }
});
