import {
  EMPTY_SAVE_LIST, SAVES_KEY, addSave, parseSaves, removeSaves, sameSaveVersion, serializeSaves, setActiveSave, type SaveList,
} from '@uttt/core';

export const PENDING_SAVE = SAVES_KEY + ':pending:';

// 互斥还不够。另一个渲染进程拿到锁时，localStorage 的上一笔写入可能尚未可见。
// IndexedDB 只保存写入序号。先写棋谱、再写同源序号，后来的事务看到对应序号才可合并。
const REVISION = SAVES_KEY + ':revision';

export async function withSaveLock(write: () => void): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(SAVES_KEY, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('lock');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  function attempt() {
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction('lock', 'readwrite');
      const lock = tx.objectStore('lock');
      const last = lock.get(0);
      let written = false;
      tx.oncomplete = () => resolve(written);
      tx.onabort = () => reject(tx.error);
      last.onsuccess = () => {
        try {
          const seen = Number(localStorage.getItem(REVISION));
          const previous = Number(last.result ?? 0);
          if (!Number.isSafeInteger(seen) || !Number.isSafeInteger(previous)) throw Error('无法核对其他标签页的存档进度。');
          // 用户清空本地存储后重新打开的页面可以从空表开始。
          const cleared = !seen && previous < performance.timeOrigin && localStorage.getItem(SAVES_KEY) === null;
          if (seen < previous && !cleared) return;
          // 先给序号留出空间，避免保存大棋谱后配额刚好用完。
          if (!seen) localStorage.setItem(REVISION, '0000000000000');
          write();
          const next = Math.max(Date.now(), previous + 1, seen + 1);
          localStorage.setItem(REVISION, String(next));
          lock.put(next, 0);
          written = true;
        } catch (error) { reject(error); }
      };
    });
  }
  try {
    for (let i = 0; i < 8; i++) {
      if (await attempt()) return;
      await new Promise(resolve => setTimeout(resolve, 2 ** i));
    }
    throw Error('尚未收到其他标签页的存档更新，请重试。');
  } finally { db.close(); }
}

/**
 * 同源标签页共用存档文件，各自仍可停在不同棋局。只把本次编辑过的行写入最新列表。
 * 保留标签页自己的基线，避免访客从房间回来时把暂停的私人棋局误认成磁盘上的新版本。
 */
export class SaveSync {
  #text: string | null = null;
  #base: SaveList = EMPTY_SAVE_LIST;
  #disk: SaveList = this.#base;

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'>, private readonly newId: () => string) {}

  read(): SaveList {
    const text = this.storage.getItem(SAVES_KEY);
    const list = parseSaves(text);
    this.#text = text;
    this.#base = this.#disk = list;
    return list;
  }

  write(local: SaveList, deleted: readonly string[] = []): SaveList {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = this.storage.getItem(SAVES_KEY);
      const disk = before === this.#text ? this.#disk : parseSaves(before, this.#disk);
      const result = disk === this.#base
        ? { local, disk: local }
        : this.#merge(local, disk, deleted);
      const serialized = result.disk === disk ? before : serializeSaves(result.disk);
      // 生成大棋谱 JSON 期间别的标签页可能刚落下一手，用新版本再合并。
      if (before !== this.storage.getItem(SAVES_KEY)) continue;
      if (serialized !== null && serialized !== before) this.storage.setItem(SAVES_KEY, serialized);
      this.#text = serialized;
      this.#base = result.local;
      this.#disk = result.disk;
      return result.local;
    }
    throw new Error('其他标签页正在更新存档，请稍后重试。');
  }

  #changes(local: SaveList) {
    const previous = new Map(this.#base.rows.map(r => [r.id, r.archive]));
    return new Set(local.rows.filter(r => !sameSaveVersion(previous.get(r.id), r.archive)).map(r => r.id));
  }

  // 写入失败后可能已经重置棋盘或切换了存档，不能只导出当前局。
  unsaved(local: SaveList) {
    const changed = this.#changes(local);
    const current = local.activeId ?? this.#base.activeId;
    return local.rows.filter(row => changed.size ? changed.has(row.id) : row.id === current);
  }

  // 关闭页面不能等待锁。仅暂存本页改过的行和它们的原版本，恢复时仍检查并发冲突。
  pending(local: SaveList) {
    const changed = this.#changes(local);
    if (!changed.size && local.activeId === this.#base.activeId) return;
    if (local.activeId) changed.add(local.activeId);
    if (this.#base.activeId) changed.add(this.#base.activeId);
    const subset = ({ rows, activeId }: SaveList) =>
      serializeSaves({ rows: rows.filter(r => changed.has(r.id)), activeId });
    return JSON.stringify([subset(this.#base), subset(local)]);
  }

  recover(disk: SaveList, text: string, pendingId: string) {
    const pair = JSON.parse(text);
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      throw Error('暂存的对局进度不完整。');
    }
    return this.#merge(parseSaves(pair[1]), disk, [], parseSaves(pair[0]), pendingId).disk;
  }

  #merge(local: SaveList, disk: SaveList, deleted: readonly string[], base = this.#base, pendingId?: string) {
    const previous = new Map(base.rows.map(r => [r.id, r.archive]));
    const current = new Map(disk.rows.map(r => [r.id, r.archive]));
    const unchanged = (id: string) => sameSaveVersion(current.get(id), previous.get(id));
    let merged = removeSaves(disk, deleted.filter(unchanged));
    let own = local;
    for (const [index, row] of [...local.rows].reverse().entries()) {
      const { id, archive } = row;
      if (sameSaveVersion(archive, previous.get(id)) || sameSaveVersion(archive, current.get(id))) continue;
      if (unchanged(id)) {
        merged = addSave(merged, row);
      } else {
        // 两页同时启动时，同一份暂存的同一行只能恢复为一个副本。
        const key = pendingId && `${pendingId}-${index}`;
        if (key && sameSaveVersion(archive, current.get(key))) continue;
        const copy = { ...row, id: key && !current.has(key) ? key : this.newId() };
        merged = addSave(merged, copy);
        own = addSave(removeSaves(own, [id]), copy);
        if (local.activeId === id) own = setActiveSave(own, copy.id);
      }
    }
    if (local.activeId !== base.activeId) {
      if (own.activeId !== null) merged = setActiveSave(merged, own.activeId);
      else if (disk.activeId === base.activeId && (!base.activeId || unchanged(base.activeId))) {
        merged = setActiveSave(merged, null);
      }
    }
    return { local: own, disk: merged };
  }
}
