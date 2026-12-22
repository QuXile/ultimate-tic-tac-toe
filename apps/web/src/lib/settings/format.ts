import {
  ordinalOf,
  type AnyRule,
  type MatchConfig,
  type Player,
  type SaveRow,
  type Settings,
} from '@uttt/core';

export function boardName(board: number): string {
  return `${ordinalOf(board)}宫`;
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

export function draftDiff(
  rule: AnyRule,
  settings: Settings,
  config: MatchConfig,
): { readonly ruleDiffers: boolean; readonly settingsDiffer: boolean } {
  return {
    ruleDiffers: rule.meta.id !== config.ruleId,
    settingsDiffer: !settingsEqual(settings, config.settings),
  };
}
