import type { AIFactory, Rule } from '../../rule';
import { randomRng } from '../../rng';
import type { Position } from '../../engine';
import { minimaxInfoText, readNoteInfo, type MinimaxSearchReport } from '../searchInfo';
import { TEMPERATURE, readNumber } from '../util';
import { MINIMAX_SETTINGS, resolveMinimaxBudget } from './settings';
import { minimaxSearch } from './search';

export function minimaxAi<S extends Position>(rule: Rule<S>): AIFactory {
  return {
    id: 'minimax', name: 'Minimax',
    description: '向前搜索多步，选择对本方有利的落子。',
    settings: () => MINIMAX_SETTINGS,
    create(settings, context, rng = randomRng()) {
      const config = {
        ...resolveMinimaxBudget(settings),
        cache: context?.cache, strategy: settings['strategy'],
        temperature: readNumber(settings, 'temperature', TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max),
      };
      const note = readNoteInfo(settings) && context?.note;
      const report = note ? (info: MinimaxSearchReport) => note(minimaxInfoText(info)) : undefined;
      return {
        selectMove(state, player) {
          return minimaxSearch(rule, state as S, player, config, rng, report);
        },
      };
    },
  };
}
