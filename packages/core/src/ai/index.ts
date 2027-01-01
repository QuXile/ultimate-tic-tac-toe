import type { AIFactory, Rule } from '../rule';
import { dualAi } from './dual';
import { mctsAi } from './mcts';
import { minimaxAi } from './minimax';
import { neuralAi } from './neural';
import { randomAi } from './random';

export { resolveAiSettings } from './util';

export function withAIs(definition: Omit<Rule, 'ais'>): Rule {
  const ais: AIFactory[] = [];
  const rule = { ...definition, ais };
  const simulation = mctsAi(rule);
  const search = minimaxAi(rule);
  ais.push(randomAi(rule), simulation, search, dualAi(rule, simulation, search), neuralAi(rule));
  return rule;
}
