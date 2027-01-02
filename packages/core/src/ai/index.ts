import type { AIFactory, Rule } from '../rule';
import { mctsAi } from './mcts';
import { minimaxAi } from './minimax';
import { neuralAi } from './neural';
import { randomAi } from './random';

export { resolveAiSettings } from './util';

export function withAIs(definition: Omit<Rule, 'ais'>): Rule {
  const ais: AIFactory[] = [];
  const rule = { ...definition, ais };
  ais.push(mctsAi(rule), minimaxAi(rule), neuralAi(rule), randomAi(rule));
  return rule;
}
