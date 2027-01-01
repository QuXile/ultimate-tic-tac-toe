import type { Position } from '../engine';
import { strategySetting } from './strategy';
import type { AIFactory, Rule } from '../rule';
import type { Move, SettingDef } from '../types';
import { randomRng } from '../rng';
import { describeMove } from '../grid';
import { requireCurrent, searchSettings } from './util';
import { countLimit } from './mcts';
import { minimaxLimits } from './minimax/settings';
import { noteInfoSetting, readNoteInfo } from './searchInfo';

export function dualAi(rule: Rule, simulation: AIFactory, search: AIFactory): AIFactory {
  const defs: readonly SettingDef[] = [
    strategySetting('mcts'), strategySetting('minimax', 'minimaxStrategy'),
    ...searchSettings('搜索量', { ...countLimit(), label: 'MCTS 模拟次数', type: 'int',
      description: '两种算法并行计算，Minimax 使用下方的深度和节点上限。' }, ...minimaxLimits),
    noteInfoSetting('在每步备注中记录两种算法的建议和最终选择。'),
  ];
  return {
    id: 'dual', local: true, name: '混合决策（实验性）',
    description: '同时运行 MCTS 与 Minimax。开局侧重模拟，越接近收官越倾向 Minimax。',
    settings: () => defs,
    create(options, context, rng = randomRng()) {
      const { minimaxStrategy = 'auto', ...common } = options;
      const simulationSettings = { ...common, noteInfo: false };
      const minimaxSettings = { ...simulationSettings, strategy: minimaxStrategy };
      const note = readNoteInfo(options) ? context?.note : undefined;
      function choose(state: Position, a: Move, b: Move): Move {
        const { grid } = state;
        const progress = (rule.movesPlayed?.(state, grid) ?? 0) /
          (rule.maxMoves?.(state, grid) ?? grid.boards * grid.cells);
        const same = a.board === b.board && a.cell === b.cell;
        const preferSearch = !same && rng.next() < progress;
        const taken = same ? '两者建议相同' : preferSearch ? '采用 Minimax' : '采用 MCTS';
        note?.(`混合决策 · MCTS 建议${describeMove(a)}，Minimax 建议${describeMove(b)}。${taken}。`);
        return preferSearch ? b : a;
      }
      return {
        async selectMove(state, player) {
          requireCurrent(rule, state, player);
          const run = (ai: AIFactory, settings: typeof common) => context?.run
            ? context.run({ aiId: ai.id, settings, state, player })
            : ai.create(settings, undefined, rng).selectMove(state, player);
          const [a, b] = await Promise.all([run(simulation, simulationSettings), run(search, minimaxSettings)]);
          return choose(state, a, b);
        },
      };
    },
  };
}
