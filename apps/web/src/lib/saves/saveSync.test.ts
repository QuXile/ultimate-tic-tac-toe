import { expect, it } from 'vitest';
import {
  addSave, createArchive, EMPTY_SAVE_LIST, parseSaves, removeSaves, saveRow, serializeSaves, setActiveSave,
  gameRule, type Archive, type SaveList,
} from '@uttt/core';
import { SaveSync } from './saveSync';

const start = createArchive({
  ruleId: gameRule.meta.id, ruleVersion: gameRule.meta.version,
  maxMoves: 81, settings: gameRule.defaults(), seats: [{ kind: 'human' }, { kind: 'human' }],
});

function put(list: SaveList, id: string, archive: Archive): SaveList {
  return addSave(list, saveRow(archive, gameRule, id, 1, 2));
}

const find = (list: SaveList, id: string) => list.rows.find(item => item.id === id)?.archive;

it('未变的行与列表可复用，同一时间戳下有新进度也能识别，写满后可导出并重试', () => {
  let raw: string | null = null, writes = 0, full = false;
  const sync = new SaveSync({
    getItem: () => raw,
    setItem: (_, text) => {
      if (full) throw Error('空间不足');
      writes++;
      raw = text;
    },
  }, () => 'copy');
  const list = sync.write(put(put(sync.read(), 'a', start), 'b', start));
  sync.write(list);
  sync.write(setActiveSave(list, null));
  expect(writes).toBe(1);
  const next = put(list, 'a', { ...start, turnElapsedMs: 120 });
  const encoded = serializeSaves(next);
  const refreshed = parseSaves(encoded, list);
  expect(find(refreshed, 'b')).toBe(start);
  expect(find(refreshed, 'a')?.turnElapsedMs).toBe(120);
  full = true;
  expect(() => sync.write(next)).toThrow('空间不足');
  expect(find(parseSaves(raw), 'a')?.turnElapsedMs).toBe(0);
  expect(sync.unsaved(setActiveSave(next, 'b'))).toEqual(next.rows.filter(r => r.id === 'a'));
  expect(sync.unsaved(put(next, 'b', { ...start, turnElapsedMs: 200 })).map(r => r.id)).toEqual(['b', 'a']);
  full = false;
  sync.write(next);
  expect(raw).toBe(encoded);
  expect(writes).toBe(2);
});

it('写入前二次检查遇到另一页提交时，保留对方及本页的新进度', () => {
  let raw: string | null = null, race = false, writes = 0;
  const sync = new SaveSync({
    getItem: () => {
      const current = raw;
      if (race) {
        race = false;
        raw = serializeSaves(put(parseSaves(raw), 'a', { ...start, turnElapsedMs: 500 }));
      }
      return current;
    },
    setItem: (_, text) => { writes++; raw = text; },
  }, () => 'copy');
  const base = sync.write(put(sync.read(), 'a', start));
  race = true;
  const own = sync.write(put(base, 'a', { ...start, turnElapsedMs: 300 }));
  expect(find(own, 'copy')?.turnElapsedMs).toBe(300);
  expect(find(parseSaves(raw), 'a')?.turnElapsedMs).toBe(500);
  sync.write(own);
  expect(writes).toBe(2);
});

it('同站点的两个标签页各自保留并发进度，旧页不会恢复已删除的存档', () => {
  let raw: string | null = null;
  const storage = { getItem: () => raw, setItem: (_: string, text: string) => { raw = text; } };
  const firstTab = new SaveSync(storage, () => 'firstTab-copy');
  const secondTab = new SaveSync(storage, () => 'secondTab-copy');
  let a = firstTab.write(setActiveSave(put(firstTab.read(), 'a', start), 'a'));
  let b = secondTab.read();
  a = firstTab.write(put(a, 'a', { ...start, turnElapsedMs: 1200 }));
  b = secondTab.write(put(b, 'snapshot', start));
  expect(find(parseSaves(raw), 'a')?.turnElapsedMs).toBe(1200);
  b = secondTab.write(put(b, 'a', { ...start, turnElapsedMs: 350 }));
  expect(b.activeId).toBe('secondTab-copy');
  const both = parseSaves(raw);
  expect(both.activeId).toBe('a');
  expect(find(both, 'a')?.turnElapsedMs).toBe(1200);
  expect(find(both, 'secondTab-copy')?.turnElapsedMs).toBe(350);
  const restored = new SaveSync(storage, () => 'restored-copy');
  const beforeDelete = restored.read();
  firstTab.write(removeSaves(a, ['a']), ['a']);
  const afterDelete = restored.write(put(beforeDelete, 'a', { ...start, turnElapsedMs: 1350 }));
  expect(afterDelete.activeId).toBe('restored-copy');
  secondTab.write(put(b, 'secondTab-copy', { ...start, turnElapsedMs: 400 }));
  const result = parseSaves(raw);
  expect(find(result, 'a')).toBeUndefined();
  expect(find(result, 'snapshot')).toEqual(start);
  expect(find(result, 'secondTab-copy')?.turnElapsedMs).toBe(400);
  expect(find(result, 'restored-copy')?.turnElapsedMs).toBe(1350);
});

it('关页前没拿到写锁，仅恢复改过的行，同一局的新进度另存，已删除的旧行不复活', () => {
  const saved = setActiveSave(put(put(EMPTY_SAVE_LIST, 'a', start), 'b', start), 'a');
  const sync = new SaveSync({ getItem: () => serializeSaves(saved), setItem: () => {} }, () => 'copy');
  const initial = sync.read();
  expect(sync.pending(initial)).toBeUndefined();
  const pending = sync.pending(put(initial, 'a', { ...start, turnElapsedMs: 200 }))!;
  const disk = put(removeSaves(saved, ['b']), 'a', { ...start, turnElapsedMs: 500 });
  const restored = sync.recover(disk, pending, 'p');
  expect(restored.rows.map(r => r.archive.turnElapsedMs)).toEqual([200, 500]);
  expect(sync.recover(restored, pending, 'p')).toBe(restored);
  expect(() => sync.recover(disk, '[null,null]', 'p')).toThrow();
  const change = sync.pending(setActiveSave(initial, 'b'))!;
  expect(sync.recover(disk, change, 'q').rows).toEqual(disk.rows);
});
