import { ruleName } from '../presets';
import { activeOf, sameArchiveContent, type Archive } from '../archive';
import { branchOutcome } from '../fold';
import type { Rule } from '../rule';
import type { Outcome, Player } from '../types';
import { checkVersion, saveArchive, SAVE_FORMAT, unpack, type SavedGame } from './save';

export const STORAGE_PREFIX = `${SAVE_FORMAT.format}:v${SAVE_FORMAT.formatVersion}:`;
export const SAVES_KEY = STORAGE_PREFIX + 'saves';
export const PREFS_KEY = STORAGE_PREFIX + 'prefs';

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
  archive: Archive, rule: Rule, id: string, startedAt: number, updatedAt = Date.now(),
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

// 计时也属于保存的进度。跨标签页没有共享引用，只有这时才需要比较具体内容。
export function sameSaveVersion(a?: Archive, b?: Archive): boolean {
  if (a === b) return true;
  if (!a || !b || a.turnElapsedMs !== b.turnElapsedMs || a.cursor !== b.cursor || a.branch !== b.branch ||
      a.swappedAtEnd !== b.swappedAtEnd || a.levels.length !== b.levels.length || a.branches.length !== b.branches.length) return false;
  if (sameArchiveContent(a, b)) return true;
  const same = (left: unknown, right: unknown) => left === right || JSON.stringify(left) === JSON.stringify(right);
  return same(a.config, b.config) && same(a.branches, b.branches) && same(a.trialOrigin, b.trialOrigin) &&
    same(a.notes, b.notes) && same(a.levels, b.levels);
}

export function parseSaves(text: string | null, previous?: SaveList): SaveList {
  if (text === null) return EMPTY_SAVE_LIST;
  const data = JSON.parse(text);
  checkVersion(data);
  if (!Array.isArray(data.rows)) throw new Error('存档列表不完整');
  const rows: SaveRow[] = [];
  const seen = new Set<string>();
  const known = new Map(previous?.rows.map(r => [r.id, r]));
  for (const file of data.rows as SavedRow[]) {
    // 仅复用逐字相同的已校验记录。时间戳相同的另一手也必须读入。
    const old = known.get(file.id);
    if (old && !seen.has(old.id) && rowJson(old) === JSON.stringify(file)) {
      seen.add(old.id);
      rows.push(old);
      continue;
    }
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

function rowJson(row: SaveRow): string {
  let json = jsonByRow.get(row);
  if (!json) {
    const { archive, ...meta } = row;
    json = JSON.stringify({ ...meta, ...saveArchive(archive) });
    jsonByRow.set(row, json);
  }
  return json;
}

export function serializeSaves({ activeId, rows }: SaveList): string {
  const head = JSON.stringify({ ...SAVE_FORMAT, activeId });
  return head.slice(0, -1) + ',"rows":[' + rows.map(rowJson).join(',') + ']}';
}

export function addSave(list: SaveList, row: SaveRow): SaveList {
  return { activeId: list.activeId, rows: [row, ...list.rows.filter(r => r.id !== row.id)] };
}

export function setActiveSave(list: SaveList, id: string | null): SaveList {
  const activeId = id !== null && list.rows.some(row => row.id === id) ? id : null;
  return activeId === list.activeId ? list : { rows: list.rows, activeId };
}

export function removeSaves(list: SaveList, ids: readonly string[]): SaveList {
  if (!ids.length) return list;
  const drop = new Set(ids);
  const rows = list.rows.filter(row => !drop.has(row.id));
  if (rows.length === list.rows.length) return list;
  const { activeId } = list;
  return { activeId: activeId !== null && drop.has(activeId) ? null : activeId, rows };
}
