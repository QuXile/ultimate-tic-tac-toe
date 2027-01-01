import {
  METRICS,
  ordinalOf,
  victoryLabels,
  type Goals,
  type Player,
  type SaveRow,
  type Settings,
} from '@uttt/core';

export function victorySummary(goals: Goals) {
  const wins = victoryLabels(goals);
  const order = goals.ranking.map(key => METRICS[key]).join(' → ');
  const ending = goals.limit ? goals.limit + ' 手' : '终局';
  return [wins.length ? wins.join('或') + '即胜' : '', order ? ending + '比' + order : ''].filter(Boolean).join(' · ');
}

export function boardName(board: number): string {
  return `${ordinalOf(board)}宫`;
}

export function targetText(selectable: readonly number[], total: number) {
  const count = selectable.length;
  if (!count) return { short: '', placement: '', reply: '' };
  if (count === 1) {
    const short = boardName(selectable[0]!);
    return { short, placement: `在第 ${selectable[0]! + 1} 宫落子`, reply: `对方在${short}落子` };
  }
  const placement = count === total ? '可选任意宫' : `可选 ${count} 个宫`;
  return { short: count === total ? '任意宫' : placement, placement, reply: '对方' + placement };
}

export function playerName(player: Player): string {
  return player === 0 ? '先手' : '后手';
}

export function saveResultLabel(kind: SaveRow['outcomeKind']): string {
  if (kind === 'playing') return '进行中';
  if (kind === 'draw') return '和棋';
  return '已中止';
}

export function stepInputValue(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

export function settingsEqual(a: Settings, b: Settings): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}
