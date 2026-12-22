import {
  EMPTY,
  GRID_SETTINGS,
  hasLineThrough,
  isBoardFull,
  macroLinesThrough,
  resolveGrid,
} from '../../grid';
import type { Grid } from '../../grid';
import {
  boardLocks,
  hasAnyMove,
  legalMoves,
  mechanicsFor,
  placeMark,
  nextBoardAfter,
  quotientGroups,
  symmetryMask,
} from '../../mechanics';
import type { LockedState, MechState } from '../../mechanics';
import { withAIs, standardMinimaxAi } from '../../ai';
import type { Rule } from '../../rule';
import type { Mark, Move, Outcome, Player, RuleInfo, SettingDef, ViewModel } from '../../types';
import { asBoardId } from '../../types';
import { withDefaults } from '../../settings';
import { fastPlayoutEngine } from '../playout';
import type { FastPlayoutRunner } from '../playout';

const MECHANICS = mechanicsFor({ firstCells: '*', lockWhen: 'line', lockRoute: 'free' });

const race: SettingDef = {
  key: 'race', label: '按宫数和先后决胜', type: 'bool', default: false,
  description: (enabled, values) => enabled
    ? '无人达成胜利条件时，比双方赢下的宫数。宫数相同则先达到该数量者胜，双方都为零则和棋。'
    : ('target' in values ? '宫数相同则和棋。' : '双方都未连线则和棋。') + '开启后先比宫数，再比先后。',
};

const STANDARD_SETTINGS = [...GRID_SETTINGS, ...MECHANICS.settings, race];

export interface StandardState extends MechState {
  readonly grid: Grid;
  readonly cells: Mark[];
  readonly owners: readonly (Player | null)[];
  readonly winner: number;
  readonly target?: number;
  readonly race: boolean;
  readonly lastClaim: Player | null;
  readonly current: Player;
}

function legalMovesOf(state: StandardState, grid: Grid): readonly Move[] {
  return state.winner >= 0 ? [] : legalMoves(state, grid);
}

export function territory(owners: StandardState['owners']): [number, number] {
  const counts: [number, number] = [0, 0];
  for (const owner of owners) if (owner !== null) counts[owner]++;
  return counts;
}

function finish(winner: number, scores: readonly [number, number] | undefined, lastClaim: Player | null): Outcome {
  if (winner >= 0) return { kind: 'win', winner: winner === 0 ? 0 : 1 };
  if (scores && scores[0] !== scores[1]) return { kind: 'win', winner: scores[0] > scores[1] ? 0 : 1 };
  if (lastClaim !== null) return { kind: 'win', winner: lastClaim === 0 ? 1 : 0 };
  return { kind: 'draw' };
}

function standardOutcome(state: StandardState, grid: Grid): Outcome | null {
  if (state.winner < 0 && hasAnyMove(state, grid)) return null;
  return finish(state.winner, state.target || state.race ? territory(state.owners) : undefined, state.lastClaim);
}

function standardApply(state: StandardState, grid: Grid, move: Move): StandardState {
  if (state.winner >= 0) throw new Error('对局已结束。');
  const actor = state.current;
  const cells = placeMark(state, grid, move);
  let owners = state.owners;
  let winner = state.winner;
  if (owners[move.board] === null && hasLineThrough(cells, grid, move.board, move.cell, actor)) {
    const owned = owners.slice();
    owned[move.board] = actor;
    owners = owned;
    if (state.target) {
      if (territory(owners)[actor] >= state.target) winner = actor;
    } else if (macroLinesThrough(grid)[move.board]!.some(line => line.every(b => owners[b] === actor))) {
      winner = actor;
    }
  }

  const placed: LockedState = { cells, lockWhen: state.lockWhen, owners };
  return {
    grid,
    cells,
    owners,
    winner,
    target: state.target,
    race: state.race,
    lastClaim: state.race && owners !== state.owners ? actor : state.lastClaim,
    nextBoard: nextBoardAfter(placed, grid, state.routes[move.cell]!, state.lockRoute),
    routes: state.routes,
    current: actor === 0 ? 1 : 0,
    opening: null,
    lockWhen: state.lockWhen,
    lockRoute: state.lockRoute,
  };
}

function standardFastPlayout(state: StandardState, grid: Grid): FastPlayoutRunner {
  const count = state.target || state.race;
  return fastPlayoutEngine(grid, state, {
    lockWhen: state.lockWhen,
    lockRoute: state.lockRoute,
    initialScore: () => count ? territory(state.owners) : [0, 0],
    initialCounts: () => [0, 0],
    gameOver: (score, _counts, winner, lastClaim) => finish(winner, count ? score : undefined, lastClaim),
  });
}

function standardView(state: StandardState, grid: Grid, selectable: readonly number[]): ViewModel {
  return {
    cells: state.cells,
    boardOwners: state.owners,
    boardDrawn: state.owners.map((owner, b) => owner === null && isBoardFull(state.cells, grid, asBoardId(b))),
    boardLocked: boardLocks(state, grid),
    selectable: state.winner >= 0 ? [] : selectable,
  };
}

function territoryInfo(state: StandardState, _: Grid, outcome: Outcome | null): RuleInfo | null {
  if (!state.target && !state.race) return null;
  const values = territory(state.owners);
  const decision = outcome?.kind === 'win' && state.winner < 0
    ? values[0] === values[1] ? `先赢下 ${values[0]} 宫` : '赢下更多宫'
    : undefined;
  return { kind: 'versus', title: state.target ? `目标 ${state.target} 宫` : '已赢宫数', values, decision };
}

export const ownership: Omit<Rule<StandardState>, 'ais'> = {
  meta: {
    id: 'standard-uttt',
    name: '标准规则',
    version: '1.0.0',
    description: '在宫内连成一线即可赢下该宫。将赢下的宫连成一线即获胜。',
  },
  settings: () => STANDARD_SETTINGS,
  defaults: () => withDefaults(STANDARD_SETTINGS, {}),
  grid: resolveGrid,
  create(settings) {
    const start = MECHANICS.create(settings);
    return { ...start, owners: new Array<Player | null>(start.grid.boards).fill(null),
      winner: -1, race: settings['race'] === true, lastClaim: null };
  },
  legal: legalMovesOf,
  apply: standardApply,
  outcome: standardOutcome,
  fastPlayout: standardFastPlayout,
  current: (state) => state.current,
  view: standardView,
  info: territoryInfo,
  maxMoves: (_state, grid) => grid.boards * grid.cells,
  movesPlayed: (state) => {
    let count = 0;
    for (const mark of state.cells) if (mark !== EMPTY) count++;
    return count;
  },
  symmetryGroups: (state, grid, legal) =>
    quotientGroups(grid, legal, symmetryMask(grid, state, grid.boards * grid.cells)),

  describeSettings: values => MECHANICS.describe(values, ...(values['race'] ? ['终局比宫数和先后'] : [])),
};

export const standardRule = withAIs(ownership, standardMinimaxAi);
