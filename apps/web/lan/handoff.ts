import {
  MATCH_SETTINGS, ROOM_SETTINGS, RULES, activeOf, branchEndPosition,
  checkSettings, loadArchive, normalizeAppSetting, roomOptions, validateConfig, withSeat,
  type AnyRule, type Archive, type SavedGame, type RoomOptions, type Seat, type Seats, type Settings,
} from '@uttt/core';
import { PLAYERS, type Places } from './protocol';

export class RoomError extends Error {}

export function checkedOptions(values: Settings): RoomOptions {
  for (const { key, label } of [...MATCH_SETTINGS, ...ROOM_SETTINGS]) {
    const value = values?.[key];
    if (value === undefined || normalizeAppSetting(key, value) !== value) {
      throw new RoomError(`「${label}」设置无效。`);
    }
  }
  return roomOptions(values);
}

function checkedRule(id: string): AnyRule {
  const rule = RULES.find(r => r.meta.id === id);
  if (!rule) throw new RoomError('无法识别对局规则。');
  return rule;
}

export function checkedConfig(ruleId: string, settings: Settings, [x, o]: Seats) {
  const rule = checkedRule(ruleId);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new RoomError('规则设置无效。');
  const { config, error } = validateConfig(rule, settings, [checkedSeat(rule, x), checkedSeat(rule, o)]);
  if (!config) throw new RoomError(error);
  return config;
}

/** 服务器只向 AI 交付本规则已声明并通过设置检查的参数。历史座位留在棋谱中。 */
export function checkedSeat(rule: AnyRule, seat: Seat): Seat {
  if (seat?.kind === 'human') return { kind: 'human' };
  if (seat?.kind !== 'ai' || !seat.settings || typeof seat.settings !== 'object' ||
      Array.isArray(seat.settings)) throw new RoomError('座位设置无效。');

  const factory = rule.ais.find(ai => ai.id === seat.aiId);
  if (!factory) throw new RoomError('此规则没有该 AI。');
  const checked = checkSettings(factory.settings(), seat.settings);
  if (!checked.ok) throw new RoomError(Object.values(checked.errors)[0] ?? 'AI 参数无效。');
  return { kind: 'ai', aiId: factory.id, settings: checked.values };
}

export function importGame(saved: SavedGame, started: boolean, keepAI: boolean, places: Places): Archive {
  const rule = checkedRule(saved?.archive?.config?.ruleId);
  let archive: Archive;
  try {
    archive = loadArchive(rule, saved);
  } catch {
    throw new RoomError('无法读取当前棋谱，请检查规则和存档。');
  }
  if (typeof started !== 'boolean' || (!started && archive.levels.length > 0) || typeof keepAI !== 'boolean') {
    throw new RoomError('对局状态与棋谱不符。');
  }
  let { seats } = archive.config;
  const current = rule.current(branchEndPosition(rule, archive, rule.grid(archive.config.settings)));
  for (const p of PLAYERS) {
    if (seats[p].kind === 'ai' && (!keepAI || places[p] !== null)) seats = withSeat(seats, p, { kind: 'human' });
  }
  return {
    ...archive, cursor: activeOf(archive), config: { ...archive.config, seats },
    turnElapsedMs: seats[current] === archive.config.seats[current] ? archive.turnElapsedMs : 0,
  };
}
