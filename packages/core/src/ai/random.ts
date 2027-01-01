import type { AIFactory, Rule } from '../rule';
import { randomRng } from '../rng';
import { requireCurrent } from './util';

export function randomAi(rule: Rule): AIFactory {
  return {
    id: 'random',
    local: true,
    name: '随机',
    description: '从可落子的格子中随机选一格。',
    settings: () => [],
    create(_settings, _context, rng = randomRng()) {
      return {
        selectMove(state, player) {
          requireCurrent(rule, state, player);
          const legal = rule.legal(state, state.grid);
          if (legal.length === 0) throw new Error('无合法走法可选');
          return legal[rng.int(legal.length)]!;
        },
      };
    },
  };
}
