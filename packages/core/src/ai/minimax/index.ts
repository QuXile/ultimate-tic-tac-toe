import type { AIFactory, Rule } from '../../rule';
import { randomRng } from '../../rng';
import { minimaxInfoText, readNoteInfo, type MinimaxSearchReport } from '../searchInfo';
import { TEMPERATURE, readNumber, requireCurrent } from '../util';
import { MINIMAX_SETTINGS, resolveMinimaxBudget } from './settings';
import { minimaxSearch } from './search';
import { standardSearch } from './standard-search';
import type { MinimaxConfig } from './settings';
import type { Move, Player, Rng } from '../../types';

export type { MinimaxConfig };

type Search<S> = (rule: Rule<S>, state: S, player: Player, config: MinimaxConfig, rng: Rng,
  report?: (info: MinimaxSearchReport) => void) => Move;

function factory<S>(search: Search<S>) {
  return (rule: Rule<S>): AIFactory => ({
    id: 'minimax', name: 'Minimax',
    description: '向前搜索多步，选择对本方有利的落子。',
    settings: () => MINIMAX_SETTINGS,
    create(settings, context, rng = randomRng()) {
      const config = {
        ...resolveMinimaxBudget(settings),
        temperature: readNumber(settings, 'temperature', TEMPERATURE.default, TEMPERATURE.min, TEMPERATURE.max),
      };
      const note = readNoteInfo(settings) && context?.note;
      const report = note ? (info: MinimaxSearchReport) => note(minimaxInfoText(info)) : undefined;
      return {
        selectMove(state, player) {
          requireCurrent(rule, state as S, player);
          return search(rule, state as S, player, config, rng, report);
        },
      };
    },
  });
}

export const standardMinimaxAi = factory(standardSearch);
export const minimaxAi = factory(minimaxSearch);
