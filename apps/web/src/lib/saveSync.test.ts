import { describe, expect, it } from 'vitest';
import {
  addSave, createArchive, parseSaves, removeSaves, saveRow, setActiveSave,
  standardRule, type Archive, type SaveList,
} from '@uttt/core';
import { SaveSync } from './saveSync';

const start = createArchive({
  ruleId: standardRule.meta.id, ruleVersion: standardRule.meta.version,
  maxMoves: 81, settings: standardRule.defaults(), seats: [{ kind: 'human' }, { kind: 'human' }],
});

function put(list: SaveList, id: string, archive: Archive): SaveList {
  return addSave(list, saveRow(archive, standardRule, id, 1, 2));
}

const find = (list: SaveList, id: string) => list.rows.find(item => item.id === id)?.archive;

describe('同源房间存档', () => {
  it('访客另存时不回滚房主进度；两页续写同一行时各自保留，删除后旧页不复活原行', () => {
    let raw: string | null = null;
    const storage = { getItem: () => raw, setItem: (_: string, text: string) => { raw = text; } };
    const host = new SaveSync(storage, () => 'host-copy');
    const guest = new SaveSync(storage, () => 'guest-copy');
    let a = host.write(setActiveSave(put(host.read(), 'a', start), 'a'));
    let b = guest.read();
    a = host.write(put(a, 'a', { ...start, turnElapsedMs: 1200 }));
    b = guest.write(put(b, 'snapshot', start));
    expect(find(parseSaves(raw), 'a')?.turnElapsedMs).toBe(1200);
    b = guest.write(put(b, 'a', { ...start, turnElapsedMs: 350 }));
    expect(b.activeId).toBe('guest-copy');
    const both = parseSaves(raw);
    expect(both.activeId).toBe('a');
    expect(find(both, 'a')?.turnElapsedMs).toBe(1200);
    expect(find(both, 'guest-copy')?.turnElapsedMs).toBe(350);
    const restored = new SaveSync(storage, () => 'restored-copy');
    const beforeDelete = restored.read();
    host.write(removeSaves(a, ['a']), ['a']);
    const afterDelete = restored.write(put(beforeDelete, 'a', { ...start, turnElapsedMs: 1350 }));
    expect(afterDelete.activeId).toBe('restored-copy');
    guest.write(put(b, 'guest-copy', { ...start, turnElapsedMs: 400 }));
    const result = parseSaves(raw);
    expect(find(result, 'a')).toBeUndefined();
    expect(find(result, 'snapshot')).toEqual(start);
    expect(find(result, 'guest-copy')?.turnElapsedMs).toBe(400);
    expect(find(result, 'restored-copy')?.turnElapsedMs).toBe(1350);
  });
});
