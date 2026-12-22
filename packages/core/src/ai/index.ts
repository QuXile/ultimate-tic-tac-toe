import type { AIFactory, Rule } from '../rule';
import type { ScoringState, StandardState } from '../rules';
import { dualAi } from './dual';
import { mctsAi } from './mcts';
import { minimaxAi } from './minimax';
import { neuralAi } from './neural';
import { randomAi } from './random';

export { resolveAiSettings } from './util';

export function withAIs<S extends StandardState | ScoringState>(
  definition: Omit<Rule<S>, 'ais'>, description?: string,
): Rule<S> {
  const ais: AIFactory[] = [];
  const rule = { ...definition, ais };
  const simulation = mctsAi(rule, { description });
  const search = minimaxAi(rule);
  ais.push(randomAi(rule), simulation, search, dualAi(rule, simulation, search), neuralAi(rule));
  return rule;
}
