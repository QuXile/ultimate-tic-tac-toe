import { GRID_SETTINGS } from '../grid';
import { checkSettings, withDefaults } from '../settings';
import type { Settings } from '../types';
import type { Position } from './access';
import { GOAL_SETTINGS, goalsOf } from './goals';
import { mechanics } from './settings';

export { mechanics };
export type { Position };
export { boardView } from './access';
export { commonRules } from './moves';

export const gameSettings = [...GRID_SETTINGS, ...mechanics.settings, ...GOAL_SETTINGS];
export const defaultSettings = withDefaults(gameSettings, {});

export function createPosition(input: Settings): Position {
  const { values, ok, errors } = checkSettings(gameSettings, input);
  if (!ok) throw Error(Object.values(errors)[0]);
  const start = mechanics.create(values);
  return {
    ...start, goals: goalsOf(values, start.grid), owners: Array(start.grid.boards).fill(null),
    lastClaim: null, scores: [0, 0], local: [0, 0], spanning: [0, 0], decision: null, end: 'playing',
  };
}
