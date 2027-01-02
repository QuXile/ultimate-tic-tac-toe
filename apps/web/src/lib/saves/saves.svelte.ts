import {
  ruleById,
  addSave,
  loadArchive,
  removeSaves,
  saveArchive,
  sameSaveVersion,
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
import { errorHint } from '../uiText';
import { browserStorage, newId } from '../storage';
import { params } from '../params.svelte';
import { PENDING_SAVE, SaveSync, withSaveLock } from './saveSync';
import { downloadText, exportName } from '../download';

const DEBOUNCE_MS = 200;

function saveReason(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') return '浏览器空间不足，请腾出空间后重试。';
    if (error.name === 'SecurityError') return '请允许浏览器保存本站数据。';
  }
  return errorHint(error, '请检查剩余空间和本站的数据权限。');
}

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
  #dirty = false;
  #pendingKeys = new Set<string>();

  readonly activeId = $derived(this.#list.activeId);
  readonly metas = $derived(canonicalOrder(this.#list.rows, this.activeId));
  writeError = $state<string | null>(null);
  #retried = $state(false);
  retrying = $state(false);
  readonly retryLabel = $derived(this.retrying ? '保存中…' : this.#retried ? '再次重试' : '重试保存');

  boot(): void {
    this.#clearQueue();
    try {
      this.#list = this.#sync.read();
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(PENDING_SAVE)) continue;
        try {
          const text = localStorage.getItem(key);
          if (text === null) continue;
          this.#list = this.#sync.recover(this.#list, text, key.slice(PENDING_SAVE.length));
          this.#pendingKeys.add(key);
        } catch (error) {
          // 隔离损坏的暂存，不影响其他标签页的恢复和当前存档的后续写入。
          params.warn('一份暂存进度未恢复，原数据已保留', saveReason(error));
        }
      }
      this.#rowId = this.activeId;
      if (this.#pendingKeys.size) this.#stage(this.#list);
    } catch (error) {
      params.error('无法读取本地存档，原数据已保留', saveReason(error));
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

  async saveCopy(archive: Archive, rule: AnyRule) {
    this.flush();
    const meta = saveRow(archive, rule, newId(), Date.now());
    const error = await this.#persist(list => addSave(list, meta));
    if (error) params.warn('副本保存失败，请重试或导出', error);
    else params.notice('已创建副本，继续落子会更新原档');
  }

  keepActive(archive: Archive, rule: AnyRule, started: boolean): void {
    const id = this.#rowId;
    if (!started || id === null || (this.activeId !== null && id !== this.activeId)) return;
    const stored = this.#list.rows.find(row => row.id === id)?.archive;
    if (sameSaveVersion(stored, archive)) {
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

  suspend(): void {
    this.flush();
    if (!this.#dirty) return;
    try {
      const data = this.#sync.pending(this.#list);
      if (!data) return;
      const key = PENDING_SAVE + newId();
      localStorage.setItem(key, data);
      this.#pendingKeys.add(key);
    } catch (error) {
      this.writeError = saveReason(error);
    }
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
      return { ok: false, error: errorHint(error, '存档内容不完整。') } as const;
    }
  }

  async remove(ids: readonly string[]) {
    this.flush();
    const before = this.#list;
    const error = await this.#persist(list => {
      if (list !== before || this.#queued) throw Error('对局进度已变化，请重新选择。');
      return removeSaves(list, ids);
    }, ids);
    if (error) params.warn('删除失败，存档已保留', error);
    return !error;
  }

  exportSelected(ids: readonly string[]): void {
    this.flush();
    const wanted = new Set(ids);
    this.#exportRows(this.metas.filter(row => wanted.has(row.id)));
  }

  exportUnsaved(): void {
    this.flush();
    const rows = this.#sync.unsaved(this.#list);
    const [row] = rows;
    if (row && rows.length === 1) this.exportArchive(row.archive, row.startedAt);
    else this.#exportRows(rows);
  }

  #exportRows(rows: readonly SaveRow[]): void {
    if (!rows.length) return params.notice('没有可导出的存档');
    const activeId = rows.some(row => row.id === this.activeId) ? this.activeId : null;
    const name = exportName('saves', null);
    downloadText(name, serializeSaves({ activeId, rows }));
    params.notice(`已导出 ${rows.length} 份存档`);
  }

  importJson(text: string) {
    let entries: SavedGame[];
    try {
      const file = JSON.parse(text);
      checkVersion(file);
      entries = Array.isArray(file.rows) ? file.rows : [file];
    } catch {
      return params.warn('请使用当前版本导出的 JSON 存档');
    }
    return this.importGames(entries);
  }

  async importGames(entries: readonly SavedGame[]) {
    const rows: SaveRow[] = [];
    const reasons = new Map<string, number>();
    const now = Date.now();
    for (const entry of entries) {
      try {
        const rule = ruleById(entry.archive.config.ruleId);
        const archive = loadArchive(rule, entry);
        const stamp = now - rows.length;
        rows.push(saveRow(archive, rule, newId(), stamp, stamp));
      } catch (error) {
        const reason = error instanceof TypeError ? '存档结构不完整。' : errorHint(error, '存档结构不完整。');
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      }
    }
    const detail = [...reasons].map(([reason, count]) => `${count} 份 · ${reason}`).join('\n');
    if (!rows.length) return params.warn('文件中没有可用的存档', detail);
    this.flush();
    const error = await this.#persist(list => ({ activeId: list.activeId, rows: [...rows, ...list.rows] }));
    if (error) return params.warn('未能保存导入的存档', error);
    const skipped = entries.length - rows.length;
    if (skipped) params.warn(`已导入 ${rows.length} 份存档，跳过 ${skipped} 份`, detail);
    else params.notice(`已导入 ${rows.length} 份存档`);
    if (rows.length === 1) return rows[0]!.id;
  }

  exportArchive(archive: Archive, startedAt: number): void {
    const name = exportName('save', startedAt);
    downloadText(name, JSON.stringify(saveArchive(archive)));
    params.notice(`已导出存档「${name}」`);
  }

  async retry() {
    if (this.retrying) return;
    this.flush();
    this.retrying = this.#retried = true;
    try {
      await this.#persist();
    } finally { this.retrying = false; }
  }

  // 自动进度即使写入失败也要留给导出，显式操作则要等落盘后再变更列表。
  #stage(list: SaveList): void {
    if (list.activeId !== this.activeId) this.#retried = false;
    this.#list = list;
    this.#rowId = list.activeId;
    this.#dirty = true;
    void this.#persist();
  }

  async #persist(update?: (current: SaveList) => SaveList, deleted?: readonly string[]) {
    try {
      await withSaveLock(() => {
        // 等锁时可能已落下下一手。以此刻的本页列表为准，冲突另存后连同防抖中的进度换号。
        const current = this.#list;
        const saved = this.#sync.write(update ? update(current) : current, deleted);
        if (saved.activeId !== null) {
          if (this.#queued?.id === current.activeId) this.#queued.id = saved.activeId;
          this.#rowId = saved.activeId;
        }
        this.#list = saved;
        this.#dirty = false;
        this.#retried = false;
        for (const key of this.#pendingKeys) localStorage.removeItem(key);
        this.#pendingKeys.clear();
        if (this.writeError) params.notice('进度已保存');
        this.writeError = null;
      });
      return null;
    } catch (error) {
      const reason = saveReason(error);
      if (!update) this.writeError = reason;
      return reason;
    }
  }
}

export const saves = new Saves();
