import type { Goals, Metric } from './goals';
import type { BoardId, Grid } from '../grid';
import type { BoardBan, Mark, Move, Outcome, Player, ViewModel } from '../types';

// 数字与 native/game.hpp 的 Restriction 对应。
export const restrictions = {
  never: [0, '不限制', '本宫还有空格就能落子。'],
  line: [1, '任一方已连线', '任一方在宫内连线后，就不能再在本宫落子。'],
  ownLine: [4, '本方已连线', '本方在宫内连过线，就不能再在本宫落子。'],
  otherLine: [5, '对方已连线', '对方在宫内连过线，本方就不能再在本宫落子。'],
  bothLines: [6, '双方均已连线', '双方都在宫内连过线后，不能再在本宫落子。'],
  owned: [8, '本宫归本方', '本方拥有该宫期间，不能在本宫落子。'],
  rivalOwned: [9, '本宫归对方', '对方拥有该宫期间，本方不能在本宫落子。'],
  ownStuck: [7, '本方无法再连线', '本方在宫内已不可能连出新线时，不能在本宫落子。'],
  anyStuck: [2, '一方无法再连线', '只要一方在宫内已不可能连出新线，就不能再在本宫落子。'],
  bothStuck: [3, '双方无法再连线', '双方在宫内都不可能连出新线时，不能再在本宫落子。'],
} as const;

export type Restriction = keyof typeof restrictions;
export type Unavailable = 'end' | 'free';

export const END_REASONS = ['playing', 'victory', 'exhausted', 'unavailable', 'limit', 'allOwned'] as const;

export interface Position {
  readonly grid: Grid;
  readonly cells: readonly Mark[];
  readonly current: Player;
  readonly ply: number;
  readonly filled: number;
  readonly open: readonly [number, number];
  readonly settled: Outcome | null;
  readonly ban: readonly [Restriction, Restriction];
  readonly unavailable: Unavailable;
  readonly routes: readonly BoardId[];
  readonly nextBoard: number | null;
  readonly opening: readonly Move[] | null;
  readonly goals: Goals;
  readonly owners: readonly (Player | null)[];
  readonly lastClaim: Player | null;
  readonly scores: readonly [number, number];
  readonly local: readonly [number, number];
  readonly spanning: readonly [number, number];
  readonly end: typeof END_REASONS[number];
  readonly decision: Metric | null;
}

export function boardView(state: Position, grid: Grid, selectable: readonly number[]): ViewModel {
  const { owners, nextBoard: target, open } = state;
  const boardBan = Array.from({ length: grid.boards }, (_, b): BoardBan => {
    const bit = 1 << b;
    if (state.filled & bit) return 'full';
    if (open[0] & bit) return open[1] & bit ? null : 1;
    return open[1] & bit ? 0 : 'both';
  });
  const view: ViewModel = {
    cells: state.cells,
    boardOwners: owners,
    boardBan,
    selectable: state.settled ? [] : selectable,
  };
  if (state.end === 'playing' || state.end === 'victory') return view;
  if (state.end === 'limit') return { ...view, endReason: '已下满 ' + state.ply + ' 手' };
  if (state.end === 'allOwned') return { ...view, endReason: '所有宫均有归属' };
  if (target === null) return { ...view, endReason: '下一方已无处可下' };
  const reason = boardBan[target] === 'full' ? '已满' : '不允许下一方落子';
  return { ...view, endReason: `第 ${target + 1} 宫${reason}` };
}
