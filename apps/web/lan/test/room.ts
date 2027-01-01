import { onTestFinished } from 'vitest';
import { createArchive, gameRule, matchConfig, roomOptions, saveArchive, type AIHost, type Player } from '@uttt/core';
import { HOST, type Command } from '../protocol';
import { Room } from '../room';

export const config = matchConfig(gameRule, { ...gameRule.defaults(), cols: 4, rows: 3, k: 3 },
  [{ kind: 'human' }, { kind: 'human' }]);

export function humanGame(): AIHost {
  return { request() { throw new Error('双人局不应搜索'); }, dispose() {} };
}

export function table(archive = createArchive(config), host: (id: string) => AIHost = humanGame, options = roomOptions({})) {
  const room = new Room('123456', {
    archive: saveArchive(archive), keepAI: true, options, started: archive.levels.length > 0,
  }, host);
  onTestFinished(() => room.leave(HOST));
  const act = (who: number, command: Command) => room.act(who, room.view().revision, command);
  const sit = (who: number, player: Player, member = who) => act(who, { action: 'sit', player, member });
  const reply = (who: number, accept = true, id = room.view().requests[0]!.id) => act(who, { action: 'reply', id, accept });
  return { room, act, sit, reply };
}

export function playing(settings = config, options = roomOptions({})) {
  const t = table(createArchive(settings), humanGame, options);
  const guest = t.room.join();
  t.sit(guest.id, 1);
  t.act(HOST, { action: 'start' });
  return { ...t, guest };
}
