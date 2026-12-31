import { activeOf, decodeMove, optionOn, isTrial, isTrialName, type Player } from '@uttt/core';
import { positionOf, type RoomView } from '../../../lan/protocol';

export function requestNotice(previous: RoomView, view: RoomView, id: number, now: number): string | null {
  const closed = previous.requests.find(r => r.from === id && !view.requests.some(next => next.id === r.id));
  if (!closed) return null;
  const before = previous.game.archive;
  const { archive } = view.game;
  if (closed.action === 'substitute' && previous.round === view.round && activeOf(archive) === activeOf(before) + 1) {
    const step = optionOn(archive, archive.branch, activeOf(before))!;
    const move = decodeMove(step.move);
    if (step.seats[step.player].kind === 'human' && closed.board === move.board && closed.cell === move.cell)
      return '已替 AI 落下一子，本步记为人类。';
  }
  if (closed.action !== 'sit' && before.branch === archive.branch && activeOf(archive) > activeOf(before)) {
    return '棋盘已有新落子，原请求已失效。';
  }
  if (previous.game !== view.game) return null;
  return closed.expires <= now ? '请求已过期。' : '请求已撤回或未获同意。';
}

export function roomNotice(
  previous: RoomView, view: RoomView, id: number, label: (player: Player, ai: string) => string,
): string | Player | null {
  const { archive, run } = view.game;
  if (previous.round !== view.round) {
    if (run === 'idle') return '棋盘已重置。';
    if (view.game.outcome) return '已载入结束的对局，可回看棋谱。';
    if (run === 'paused') return '已载入存档，对局已暂停。';
    return previous.places.some((occupant, p) => occupant !== view.places[p]) ? '已换边开局。' : '新局已开始。';
  }
  const was = positionOf(previous.places, id);
  const mine = positionOf(view.places, id);
  if (mine !== null && mine !== was) return mine;
  if (mine === null && was !== null) {
    const replacement = archive.config.seats[was];
    return replacement.kind === 'ai' ? `${label(was, replacement.aiId)} 已接手，你已回到观战席。` : '已回到观战席。';
  }
  const before = previous.game.archive;
  if (before.branch !== archive.branch) {
    if (isTrialName(archive.branch)) return `已进入推演 ${archive.branch}，房主和棋手都能替双方试走。`;
    return `${isTrial(before) ? '已退出推演，' : ''}实战已切换到分支 ${archive.branch}。`;
  }
  const step = activeOf(archive);
  return activeOf(before) > step ? `已撤到第 ${step} 步。` : null;
}
