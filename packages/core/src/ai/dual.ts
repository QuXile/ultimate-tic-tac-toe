import type { AIFactory, Rule } from '../rule';
import type { Move, SettingDef } from '../types';
import { randomRng } from '../rng';
import { describeMove } from '../grid';
import { NORMAL, SEARCH_MS_MAX, gridOf, readBudget, requireCurrent } from './util';
import { noteInfoSetting, readNoteInfo } from './searchInfo';

const budget = { key: 'timeLimitMs', default: NORMAL.ms, min: 20, max: SEARCH_MS_MAX };
const settings: readonly SettingDef[] = [
  {
    ...budget, type: 'int',
    label: '每步限时（毫秒）',
    description: 'MCTS 和 Minimax 同时思考，分别使用这一时限。',
  },
  noteInfoSetting('在每步备注中记录两种算法的建议和最终选择。'),
];

export function dualAi<S>(rule: Rule<S>, simulation: AIFactory, search: AIFactory): AIFactory {
  return {
    id: 'dual', local: true, name: '混合决策（实验性）',
    description: '同时运行 MCTS 与 Minimax。开局侧重模拟，越接近收官越倾向 Minimax。',
    settings: () => settings,
    create(options, context, rng = randomRng()) {
      const settings = { budget: 'time', timeLimitMs: readBudget(options, budget) };
      const note = readNoteInfo(options) ? context?.note : undefined;
      function choose(state: S, a: Move, b: Move): Move {
        const grid = gridOf(state);
        const progress = (rule.movesPlayed?.(state, grid) ?? 0) /
          (rule.maxMoves?.(state, grid) ?? grid.boards * grid.cells);
        const same = a.board === b.board && a.cell === b.cell;
        const preferSearch = !same && rng.next() < progress;
        const taken = same ? '两者建议相同' : preferSearch ? '采用 Minimax' : '采用 MCTS';
        note?.(`混合决策 · MCTS 建议${describeMove(a)}，Minimax 建议${describeMove(b)}。${taken}。`);
        return preferSearch ? b : a;
      }
      return {
        selectMove(state, player) {
          const a = simulation.create(settings, undefined, rng).selectMove(state, player);
          const b = search.create(settings, undefined, rng).selectMove(state, player);
          return choose(state as S, a, b);
        },
        async selectMoveAsync(state, player) {
          if (!context?.run) return this.selectMove(state, player);
          requireCurrent(rule, state as S, player);
          const [a, b] = await Promise.all([
            context.run({ aiId: simulation.id, settings, state, player }),
            context.run({ aiId: search.id, settings, state, player }),
          ]);
          return choose(state as S, a, b);
        },
      };
    },
  };
}
