import type { MatchConfig } from './archive';
import { declaredMaxMoves } from './fold';
import type { AnyRule } from './rule';
import { checkSettings } from './settings';
import type { Seats, Settings } from './types';

export function matchConfig(rule: AnyRule, values: Settings, seats: Seats): MatchConfig {
  const settings = { ...values };
  for (const def of rule.settings()) {
    if (def.visibleWhen?.(values) === false) settings[def.key] = def.default;
  }
  const maxMoves = declaredMaxMoves(rule, rule.create(settings), rule.grid(settings));
  return { ruleId: rule.meta.id, ruleVersion: rule.meta.version, settings, seats, maxMoves };
}

export function validateConfig(rule: AnyRule, draft: Settings, seats: Seats) {
  const { values, errors: fieldErrors, ok } = checkSettings(rule.settings(), draft);
  if (!ok) return { fieldErrors, error: Object.values(fieldErrors)[0]!, config: null };
  try {
    return { fieldErrors, error: null, config: matchConfig(rule, values, seats) };
  } catch (error) {
    return { fieldErrors, error: error instanceof Error ? error.message : String(error), config: null };
  }
}
