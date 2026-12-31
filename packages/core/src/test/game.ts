import { presetSettings } from '../presets';
import { createArchive, type Archive, type MatchConfig } from '../archive';
import { play, type EditResult } from '../edit';
import { branchEndPosition } from '../fold';
import { gameRule as rule } from '../rules';
import type { Seats } from '../types';

export const preset = (id: string) => presetSettings(id);
// 跨尺寸对照和旧棋谱使用同一组可缩放的首步条件。正式预设的逐宫限制由 presets.test.ts 单独核对。
export const scoring = { ...preset('scoring-default'), firstBoards: 'center', firstCells: 'side' };
export const conquest = preset('conquest-default');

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
