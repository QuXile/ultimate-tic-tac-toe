import {
  ruleById,
  addSave,
  loadArchive,
  removeSaves,
  saveArchive,
  checkVersion,
  saveRow,
  serializeSaves,
  validateArchive,
  type SavedGame,
  setActiveSave,
  EMPTY_SAVE_LIST,
  type AnyRule,
  type Archive,
  type SaveList,
  type SaveRow,
} from '@uttt/core';
import { browserStorage, newId } from '../storage';
import { params } from '../params.svelte';
import { SaveSync } from './saveSync';
import { downloadText, exportName } from '../download';

const DEBOUNCE_MS = 200;

function canonicalOrder(metas: readonly SaveRow[], activeId: string | null): readonly SaveRow[] {
  return [...metas].sort((a, b) =>
    Number(b.id === activeId) - Number(a.id === activeId) || b.updatedAt - a.updatedAt);
}

class Saves {
  readonly #sync = new SaveSync(browserStorage, newId);
  #list = $state.raw<SaveList>(EMPTY_SAVE_LIST);
  #timer?: ReturnType<typeof setTimeout>;
  #queued?: { archive: Archive; rule: AnyRule; id: string };
  #rowId: string | null = null;

  readonly activeId = $derived(this.#list.activeId);
  readonly metas = $derived(canonicalOrder(this.#list.rows, this.activeId));
  writeError = $state<string | null>(null);

  boot(): void {
    this.#clearQueue();
    try {
      this.#list = this.#sync.read();
      this.#rowId = this.activeId;
    } catch (error) {
      params.error('无法读取本地存档，原数据已保留。请在关闭页面前导出本局。', String(error));
    }
  }

  #clearQueue(): void {
    clearTimeout(this.#timer);
    this.#timer = this.#queued = undefined;
  }

  beginRow(): void {
    this.flush();
    if (this.activeId !== null) this.#stage(setActiveSave(this.#list, null));
    this.#rowId = newId();
  }

  saveCopy(archive: Archive, rule: AnyRule): void {
    this.flush();
    const meta = saveRow(archive, rule, newId(), Date.now());
    const error = this.#persist(addSave(this.#list, meta));
    if (error) params.error('另存失败。请腾出空间后重试，或导出存档。', error);
    else params.notice('已创建副本，继续落子仍会更新原存档。');
  }

  keepActive(archive: Archive, rule: AnyRule, started: boolean): void {
    const id = this.#rowId;
    if (!started || id === null || (this.activeId !== null && id !== this.activeId)) return;
    const stored = this.#list.rows.find(row => row.id === id)?.archive;
    if (stored && sameArchive(stored, archive)) {
      this.#clearQueue();
      return;
    }
    this.#queued = { archive, rule, id };
    if (!stored) this.flush();
    else this.#timer ??= setTimeout(() => this.flush(), DEBOUNCE_MS);
  }

  flush(): void {
    if (!this.#queued) return;
    const { archive, rule, id } = this.#queued;
    this.#clearQueue();
    const startedAt = this.#list.rows.find(item => item.id === id)?.startedAt ?? Date.now();
    const meta = saveRow(archive, rule, id, startedAt);
    this.#stage({ ...addSave(this.#list, meta), activeId: id });
  }

  activate(id: string): void {
    this.flush();
    this.#stage(setActiveSave(this.#list, id));
  }

  archiveOf(id: string) {
    const row = this.#list.rows.find(item => item.id === id);
    if (!row) return { ok: false, error: '这份存档已不存在' } as const;
    try {
      const rule = ruleById(row.ruleId);
      return { ok: true, rule, archive: validateArchive(rule, row.archive) } as const;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) } as const;
    }
  }

  remove(ids: readonly string[]): boolean {
    this.flush();
    const error = this.#persist(removeSaves(this.#list, ids), ids);
    if (error) params.error('删除失败，存档已保留。', error);
    return !error;
  }

  exportSelected(ids: readonly string[]): void {
    this.flush();
    const wanted = new Set(ids);
    const rows = this.metas.filter(row => wanted.has(row.id));
    if (!rows.length) return params.error('选中的存档都已不存在。');
    const activeId = this.activeId !== null && wanted.has(this.activeId) ? this.activeId : null;
    const name = exportName('saves', null);
    downloadText(name, serializeSaves({ activeId, rows }));
    params.notice(`已导出 ${rows.length} 份存档。`);
  }

  importJson(text: string): void {
    let entries: SavedGame[];
    try {
      const file = JSON.parse(text);
      checkVersion(file);
      entries = Array.isArray(file.rows) ? file.rows : [file];
    } catch {
      return params.error('导入失败。请选择用当前版本导出的存档。');
    }
    this.importGames(entries);
  }

  importGames(entries: readonly SavedGame[]): string | void {
    const rows: SaveRow[] = [];
    const now = Date.now();
    for (const entry of entries) {
      try {
        const rule = ruleById(entry.archive.config.ruleId);
        const archive = loadArchive(rule, entry);
        const stamp = now - rows.length;
        rows.push(saveRow(archive, rule, newId(), stamp, stamp));
      } catch {
        continue;
      }
    }
    if (!rows.length) return params.error('导入失败。文件中没有可用的存档。');
    this.flush();
    const error = this.#persist({ activeId: this.activeId, rows: [...rows, ...this.#list.rows] });
    if (error) return params.error('导入失败。请允许浏览器保存数据，并确认剩余空间充足。');
    const skipped = entries.length - rows.length;
    params.notice(`已导入 ${rows.length} 份存档${skipped ? `，跳过 ${skipped} 份无效存档` : ''}。`);
    if (rows.length === 1) return rows[0]!.id;
  }

  exportArchive(archive: Archive, startedAt: number): void {
    const name = exportName('save', startedAt);
    downloadText(name, JSON.stringify(saveArchive(archive)));
    params.notice(`已导出存档「${name}」。`);
  }

  retry(): void {
    if (this.#queued) this.flush();
    else this.#persist(this.#list);
    if (this.writeError) params.error('仍未能保存，请先导出。', this.writeError);
    else params.notice('对局进度已保存。');
  }

  // 自动进度即使写入失败也要留给导出，显式操作则要等落盘后再变更列表。
  #stage(list: SaveList): void {
    this.#list = list;
    this.#rowId = list.activeId;
    this.#persist(list);
  }

  #persist(next: SaveList, deleted?: readonly string[]): string | null {
    try {
      this.#list = this.#sync.write(next, deleted);
      if (this.activeId !== null) this.#rowId = this.activeId;
      this.writeError = null;
      return null;
    } catch (error) {
      const reason = String(error);
      if (next === this.#list && this.writeError !== reason) {
        this.writeError = reason;
        params.error('进度仅保留在本页，请在关闭页面前导出存档。', reason);
      }
      return reason;
    }
  }
}

function sameArchive(a: Archive, b: Archive): boolean {
  if (
    a.cursor !== b.cursor || a.branch !== b.branch || a.swappedAtEnd !== b.swappedAtEnd ||
    a.turnElapsedMs !== b.turnElapsedMs ||
    a.levels.length !== b.levels.length || a.branches.length !== b.branches.length
  ) return false;
  if (a.levels === b.levels && a.branches === b.branches && a.config === b.config && a.notes === b.notes && a.trialOrigin === b.trialOrigin) {
    return true;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

export const saves = new Saves();
