import { expect, it } from 'vitest';
import {
  addSave, createArchive, parseSaves, removeSaves, saveRow, setActiveSave,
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
