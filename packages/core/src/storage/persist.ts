import { ruleName } from '../presets';
import { activeOf, type Archive } from '../archive';
import { branchOutcome } from '../fold';
import type { AnyRule } from '../rule';
import type { Outcome, Player } from '../types';
import { checkVersion, saveArchive, SAVE_FORMAT, unpack, type SavedGame } from './save';

export const STORAGE_PREFIX = `${SAVE_FORMAT.format}:v${SAVE_FORMAT.formatVersion}:`;
export const SAVES_KEY = STORAGE_PREFIX + 'saves';
export const PREFS_KEY = STORAGE_PREFIX + 'prefs';

export function suggestedFileName(ruleId: string, stamp: number, extension: string): string {
  const safeRule = ruleId.replace(/[^a-zA-Z0-9-]/g, '-');
  const ext = extension.replace(/^\./, '');
  return `uttt-${safeRule}-${stamp}.${ext}`;
}

export function bundleFileName(now: Date, extension: string): string {
  const ext = extension.replace(/^\./, '');
  return `uttt-saves-${now.toISOString().replace(/[:.]/g, '-')}.${ext}`;
}

export interface SaveRow {
  readonly id: string;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly ruleId: string;
  readonly ruleName: string;
  readonly settings: string;
  readonly moves: number;
  readonly outcomeKind: Outcome['kind'] | 'playing';
  readonly winner: Player | null;
  readonly archive: Archive;
}

export function saveRow(
  archive: Archive, rule: AnyRule, id: string, startedAt: number, updatedAt = Date.now(),
): SaveRow {
  const outcome = branchOutcome(rule, archive, rule.grid(archive.config.settings));
  return {
    id, startedAt, updatedAt,
    ruleId: rule.meta.id,
    ruleName: ruleName(archive.config.settings),
    settings: rule.describeSettings(archive.config.settings),
    moves: activeOf(archive),
    outcomeKind: outcome?.kind ?? 'playing',
    winner: outcome?.kind === 'win' ? outcome.winner : null,
    archive,
  };
}

export interface SaveList {
  readonly activeId: string | null;
  readonly rows: readonly SaveRow[];
}

export const EMPTY_SAVE_LIST: SaveList = { activeId: null, rows: [] };

interface SavedRow extends Omit<SaveRow, 'archive'>, SavedGame {}

export function parseSaves(text: string | null): SaveList {
  if (text === null) return EMPTY_SAVE_LIST;
  const data = JSON.parse(text);
  checkVersion(data);
  if (!Array.isArray(data.rows)) throw new Error('存档列表不完整');
  const rows: SaveRow[] = [];
  const seen = new Set<string>();
  for (const file of data.rows as SavedRow[]) {
    const archive = unpack(file);
    const { id, startedAt, updatedAt, ruleId, ruleName, settings, moves, outcomeKind, winner } = file;
    if (!id || typeof id !== 'string' || seen.has(id) || typeof ruleName !== 'string' ||
        typeof settings !== 'string' || ruleId !== archive.config.ruleId ||
        !Number.isFinite(startedAt) || !Number.isFinite(updatedAt) || !Number.isInteger(moves) ||
        !['win', 'draw', 'aborted', 'playing'].includes(outcomeKind) ||
        (outcomeKind === 'win' ? winner !== 0 && winner !== 1 : winner !== null)) {
      throw new Error('存档信息无效');
    }
    seen.add(id);
    rows.push({ id, startedAt, updatedAt, ruleId, ruleName, settings, moves, outcomeKind, winner, archive });
  }
  return { activeId: seen.has(data.activeId) ? data.activeId : null, rows };
}

const jsonByRow = new WeakMap<SaveRow, string>();

export function serializeSaves({ activeId, rows }: SaveList): string {
  const head = JSON.stringify({ ...SAVE_FORMAT, activeId });
  const entries = rows.map(row => {
    let json = jsonByRow.get(row);
    if (!json) {
      const { archive, ...meta } = row;
      json = JSON.stringify({ ...meta, ...saveArchive(archive) });
      jsonByRow.set(row, json);
    }
    return json;
  });
  return head.slice(0, -1) + ',"rows":[' + entries.join(',') + ']}';
}

export function addSave(list: SaveList, row: SaveRow): SaveList {
  return { activeId: list.activeId, rows: [row, ...list.rows.filter(r => r.id !== row.id)] };
}

export function setActiveSave({ rows }: SaveList, id: string | null): SaveList {
  return { rows, activeId: id !== null && rows.some(row => row.id === id) ? id : null };
}

export function removeSaves({ rows, activeId }: SaveList, ids: readonly string[]): SaveList {
  const drop = new Set(ids);
  return {
    activeId: activeId !== null && drop.has(activeId) ? null : activeId,
    rows: rows.filter(row => !drop.has(row.id)),
  };
}
