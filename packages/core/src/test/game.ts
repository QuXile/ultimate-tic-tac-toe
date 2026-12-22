import { createArchive, type Archive, type MatchConfig } from '../archive';
import { play, type EditResult } from '../edit';
import { branchEndPosition } from '../fold';
import { standardRule as rule } from '../rules';
import type { Seats } from '../types';

export const human = { kind: 'human' } as const;
export const ai = { kind: 'ai', aiId: 'random', settings: {} } as const;
export const config: MatchConfig = {
  ruleId: rule.meta.id, ruleVersion: rule.meta.version, maxMoves: 81,
  settings: rule.defaults(), seats: [human, human],
};
export const grid = rule.grid(config.settings);

export function must(result: EditResult): Archive {
  if (!result.ok) throw new Error(result.error);
  return result.archive;
}

export function line(steps: number, seats: Seats = config.seats): Archive {
  let a = createArchive({ ...config, seats });
  for (let i = 0; i < steps; i++) {
    const legal = rule.legal(branchEndPosition(rule, a, grid), grid);
    a = must(play(rule, a, grid, legal[0]!, 100 * (i + 1)));
  }
  return a;
}
