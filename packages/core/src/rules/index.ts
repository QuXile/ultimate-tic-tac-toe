import { conquestRule } from './conquest';
import type { AnyRule } from '../rule';
import { scoringRule } from './scoring';
import { standardRule } from './standard';

export { standardRule, type StandardState } from './standard';
export { scoringRule, type ScoringState } from './scoring';

export { conquestRule };
export const RULES: readonly AnyRule[] = [standardRule, scoringRule, conquestRule];

export function ruleById(id: string): AnyRule {
  const found = RULES.find((rule) => rule.meta.id === id);
  if (found === undefined) {
    throw new Error(`找不到规则「${id}」，可选规则有 ${RULES.map((rule) => rule.meta.id).join('、')}`);
  }
  return found;
}
