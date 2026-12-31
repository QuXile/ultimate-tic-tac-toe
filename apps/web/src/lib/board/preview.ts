import { describeMove, gameRule, metricCounts, type Move, type Position } from '@uttt/core';
import { targetText } from '../settings/format';

// 主棋盘与复盘共用这一手的结果。归属、积分和下一方权限都由规则决定。
export function previewMove(state: Position, move: Move) {
  const { grid } = state;
  const rule = gameRule, player = rule.current(state);
  const next = rule.apply(state, grid, move);
  const legal = rule.legal(next, grid);
  const targets = new Set<number>();
  for (const candidate of legal) targets.add(candidate.board);
  const parts = [];
  let destination: string, reply: string;
  const previous = state.owners[move.board];
  const owner = next.owners[move.board];
  if (previous !== owner) parts.push(owner === null ? '解除本宫归属' : owner === player ? '取得本宫' : '本宫归对方');
  const mask = 1 << move.board;
  if (next.filled & mask) parts.push('本宫已满');
  else if (!(next.open[0] & mask) && !(next.open[1] & mask)) parts.push('本宫封闭');
  const other = player ? 0 : 1;
  for (const [key, name] of [['local', '宫内线'], ['cross', '宫间线'], ['macro', '全盘连宫']] as const) {
    if (key === 'macro' && previous === owner) continue;
    const before = metricCounts(state, key), after = metricCounts(next, key);
    const formed = after[player] - before[player], broken = before[other] - after[other];
    if (formed > 0) parts.push('形成 ' + formed + ' 条' + name);
    if (broken > 0) parts.push('打破对方 ' + broken + ' 条' + name);
  }
  const gained = next.scores[player] - state.scores[player];
  const lost = state.scores[other] - next.scores[other];
  if (gained) parts.push((gained > 0 ? '得 ' : '减 ') + Math.abs(gained) + ' 分');
  if (lost) parts.push((lost > 0 ? '对方减 ' : '对方得 ') + Math.abs(lost) + ' 分');
  if (!legal.length) {
    const after = rule.view(next, grid, []);
    if (after.endReason) parts.push(after.endReason);
    const outcome = rule.outcome(next, grid);
    reply = destination = outcome?.kind === 'win' ? outcome.winner === player ? '本步获胜' : '本步落败'
      : outcome?.kind === 'draw' ? '和棋' : '本局结束';
  } else {
    ({ short: destination, reply } = targetText([...targets], grid.boards));
  }
  return { next, targets, move: describeMove(move), destination, reply, effects: parts.join(' · ') };
}
