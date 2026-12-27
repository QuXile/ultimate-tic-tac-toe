import {
  MAX_THINKING_MS, assertArchive, branchPath, pruneNotes, type Archive, type Option,
} from '../archive';
import { declaredMaxMoves, position } from '../fold';
import type { AnyRule } from '../rule';
import { checkSettings } from '../settings';
import type { Player, Seats, SettingDef, Settings } from '../types';

export const SAVE_FORMAT = { format: 'ultimate-tic-tac-toe', formatVersion: 2 } as const;

type Step = [move: string, player: Player, seats: number, ms: number | null, branches: readonly string[]];

export type SavedGame = typeof SAVE_FORMAT & {
  readonly archive: Omit<Archive, 'levels'> & { levels: Step[][] };
  readonly history: Seats[];
};

export function saveArchive(archive: Archive): SavedGame {
  const index = new Map<Seats, number>([[archive.config.seats, 0]]);
  const history: Seats[] = [];
  const levels = archive.levels.map(level => level.options.map<Step>(option => {
    let pair = index.get(option.seats);
    if (pair === undefined) {
      pair = history.push(option.seats);
      index.set(option.seats, pair);
    }
    return [option.move, option.player, pair, option.thinkingMs ?? null, option.branches];
  }));
  return { ...SAVE_FORMAT, archive: { ...archive, levels }, history };
}

export function checkVersion(data: unknown): void {
  const file = data as SavedGame | null;
  if (file?.format !== SAVE_FORMAT.format || file.formatVersion !== SAVE_FORMAT.formatVersion) {
    throw new Error('存档版本不受支持，请选择用当前版本导出的文件。');
  }
}

export function unpack(file: SavedGame): Archive {
  checkVersion(file);
  const { archive, history } = file;
  if (!Array.isArray(history) || !Array.isArray(archive?.levels)) throw new Error('棋谱不完整');
  const pairs = [archive.config.seats, ...history];
  if (pairs.some(pair => !Array.isArray(pair) || pair.length !== 2)) throw new Error('存档中的座位无效');
  const levels = archive.levels.map(steps => ({
    options: steps.map<Option>(step => {
      if (!Array.isArray(step) || step.length !== 5) throw new Error('走法不完整');
      const [move, player, at, ms, branches] = step;
      const seats = pairs[at];
      if (!Number.isInteger(at) || !seats) throw new Error('走法缺少座位');
      if (ms !== null && (!Number.isInteger(ms) || ms < 0 || ms > MAX_THINKING_MS)) {
        throw new Error('思考时间无效');
      }
      return { player, move, seats, branches, ...(ms === null ? {} : { thinkingMs: ms }) };
    }),
  }));
  return { ...archive, levels };
}

function checkValues(defs: readonly SettingDef[], settings: Settings): void {
  const checked = checkSettings(defs, settings);
  if (!checked.ok || Object.keys(settings).length !== defs.length ||
      defs.some(def => settings[def.key] !== checked.values[def.key])) {
    throw new Error('存档中的设置缺失或无效');
  }
}

export function validateArchive(rule: AnyRule, archive: Archive): Archive {
  const { config, levels, branches } = archive;
  if (config.ruleId !== rule.meta.id || config.ruleVersion !== rule.meta.version) {
    throw new Error('存档的规则或版本与当前规则不符');
  }
  checkValues(rule.settings(), config.settings);
  const grid = rule.grid(config.settings);
  if (config.maxMoves !== declaredMaxMoves(rule, rule.create(config.settings), grid)) throw new Error('存档步数上限与规则不符');
  if (levels.length > config.maxMoves || levels.length > grid.boards * grid.cells) {
    throw new Error('棋谱超出步数上限');
  }
  assertArchive(archive);
  if (pruneNotes(archive) !== archive) throw new Error('备注没有对应走法');
  const pairs = new Set([config.seats]);
  for (const { options } of levels) for (const option of options) pairs.add(option.seats);
  for (const seats of pairs) {
    for (const seat of seats) {
      if (seat.kind === 'human') continue;
      const ai = rule.ais.find(item => item.id === seat.aiId);
      if (seat.kind !== 'ai' || !ai) throw new Error('存档中的 AI 不可用');
      checkValues(ai.settings(), seat.settings);
    }
  }
  for (const { name } of branches) {
    const path = branchPath(archive, name);
    position(rule, archive, grid, path.length, path);
  }
  return archive;
}

export function loadArchive(rule: AnyRule, data: unknown): Archive {
  return validateArchive(rule, unpack(data as SavedGame));
}
