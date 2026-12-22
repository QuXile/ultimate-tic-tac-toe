import type { AIFactory, Rule } from '../rule';
import { randomRng } from '../rng';
import { gridOf, requireCurrent } from './util';

export function randomAi<S>(rule: Rule<S>): AIFactory {
  return {
    id: 'random',
    local: true,
    name: '随机',
    description: '从可落子的格子中随机选一格。',
    settings: () => [],
    create(_settings, _context, rng = randomRng()) {

      return {
        selectMove(state, player) {
          const s = state as S;
          requireCurrent(rule, s, player);

          const legal = rule.legal(s, gridOf(s));
          if (legal.length === 0) throw new Error('无合法走法可选');
          return legal[rng.int(legal.length)]!;
        },
      };
    },
  };
}
