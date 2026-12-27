import {
  EMPTY_SAVE_LIST, SAVES_KEY, addSave, parseSaves, removeSaves, serializeSaves, setActiveSave, type SaveList,
} from '@uttt/core';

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
      const disk = before === this.#text ? this.#disk : parseSaves(before);
      const result = disk === this.#base
        ? { local, disk: local }
        : this.#merge(local, disk, deleted);
      const serialized = serializeSaves(result.disk);
      // 生成大棋谱 JSON 期间别的标签页可能刚落下一手，用新版本再合并。
      if (before !== this.storage.getItem(SAVES_KEY)) continue;
      this.storage.setItem(SAVES_KEY, serialized);
      this.#text = serialized;
      this.#base = result.local;
      this.#disk = result.disk;
      return result.local;
    }
    throw new Error('其他标签页正在更新存档，请稍后重试。');
  }

  #merge(local: SaveList, disk: SaveList, deleted: readonly string[]) {
    const base = this.#base;
    const previous = new Map(base.rows.map(r => [r.id, r.archive]));
    const current = new Map(disk.rows.map(r => [r.id, r.archive]));
    const unchanged = (id: string) => current.get(id) === previous.get(id) ||
      JSON.stringify(current.get(id)) === JSON.stringify(previous.get(id));
    let merged = removeSaves(disk, deleted.filter(unchanged));
    let own = local;
    for (const row of [...local.rows].reverse()) {
      const { id, archive } = row;
      if (archive === previous.get(id)) continue;
      if (unchanged(id)) {
        merged = addSave(merged, row);
      } else if (JSON.stringify(archive) !== JSON.stringify(current.get(id))) {
        const copy = { ...row, id: this.newId() };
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
