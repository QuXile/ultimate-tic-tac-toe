import type { Seat } from '@uttt/core';
import { unpackRoom, type RoomPacket, type RoomView } from '../../../lan/protocol';
import { settingsEqual } from '../settings/format';

function stableSeat(current: Seat, incoming: Seat): Seat {
  if (current.kind === 'human' && incoming.kind === 'human') return current;
  if (current.kind === 'ai' && incoming.kind === 'ai' && current.aiId === incoming.aiId &&
      settingsEqual(current.settings, incoming.settings)) return current;
  return incoming;
}

// 只有全谱会重新创建配置。保留本局未改的设置和座位引用，避免清空正在编辑的草稿。
export function nextView(packet: RoomPacket, previous: RoomView | null): RoomView | null {
  const view = unpackRoom(packet, previous);
  if (!view || !previous || view === previous) return view;
  if (settingsEqual(previous.options, view.options)) view.options = previous.options;
  if (packet.game?.archive && previous.round === view.round) {
    const { archive } = view.game;
    const prior = previous.game.archive.config;
    const [x, o] = prior.seats;
    const first = stableSeat(x, archive.config.seats[0]);
    const second = stableSeat(o, archive.config.seats[1]);
    const config = first === x && second === o ? prior : { ...prior, seats: [first, second] as const };
    view.game = { ...view.game, archive: { ...archive, config } };
  }
  return view;
}
