import type { AIFactory, Rule } from '../rule';
import { dualAi } from './dual';
import { mctsAi } from './mcts';
import { randomAi } from './random';

export { minimaxAi, standardMinimaxAi } from './minimax';
export { resolveAiSettings } from './util';

export function withAIs<S>(
  definition: Omit<Rule<S>, 'ais'>, minimax: (rule: Rule<S>) => AIFactory, description?: string,
): Rule<S> {
  const ais: AIFactory[] = [];
  const rule = { ...definition, ais };
  const simulation = mctsAi(rule, { description });
  const search = minimax(rule);
  ais.push(randomAi(rule), simulation, search, dualAi(rule, simulation, search));
  return rule;
}
