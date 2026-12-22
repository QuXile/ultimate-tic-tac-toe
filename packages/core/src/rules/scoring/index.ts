import {
  GRID_SETTINGS,
  completedFlatLines,
  completedLines,
  countOwnedThrough,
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
import { withAIs, minimaxAi } from '../../ai';
import type {
  GridLine,
  Mark,
  Move,
  Outcome,
  Player,
  RuleInfo,
  SettingDef,
  Settings,
  SettingValue,
  ViewModel,
} from '../../types';
import { asBoardId } from '../../types';
import { withDefaults } from '../../settings';

import { fastPlayoutEngine, type FastPlayoutRunner } from '../playout';

const MECHANICS = mechanicsFor({
  firstCells: 'center-sides',
  lockWhen: 'never',
  lockRoute: 'end',
});

const CROSS_LINES_SETTING: SettingDef = {
  key: 'crossLines',
  label: '跨宫连线计分',
  type: 'bool',
  default: false,
  description: '开启后，跨宫连线也得分。封宫条件始终只看宫内连线。',
};

const TIE_BREAK_MODES = ['moves', 'first', 'second', 'none'] as const;
type TieBreak = (typeof TIE_BREAK_MODES)[number];

const TIE_BREAK_SETTING: SettingDef = {
  key: 'tieBreak',
  label: '同分判定',
  type: 'select',
  default: 'moves',
  options: [
    { value: 'moves', label: '用子少者胜' },
    { value: 'first', label: '同分先手胜' },
    { value: 'second', label: '同分后手胜' },
    { value: 'none', label: '同分即和棋' },
  ],
  description: (value) => {
    switch (tieBreakOf(value)) {
      case 'first':
        return '积分相同时先手胜，不再看步数。';
      case 'second':
        return '积分相同时后手胜，不再看步数。';
      case 'none':
        return '积分相同时算和棋。';
      default:
        return '同分时，用子少的一方胜。用子数也相同则和棋。';
    }
  },
};

function tieBreakOf(value: SettingValue | undefined): TieBreak {
  return typeof value === 'string' && (TIE_BREAK_MODES as readonly string[]).includes(value)
    ? (value as TieBreak)
    : 'moves';
}

const SCORING_SETTINGS = [...GRID_SETTINGS, ...MECHANICS.settings, CROSS_LINES_SETTING, TIE_BREAK_SETTING];

export interface ScoringState extends MechState {
  readonly grid: Grid;
  readonly cells: Mark[];
  readonly scores: readonly [number, number];
  readonly moveCounts: readonly [number, number];
  readonly current: Player;
  readonly crossLines: boolean;
  readonly tieBreak: TieBreak;
}

function rankOf(
  scores: readonly [number, number],
  moveCounts: readonly [number, number],
  tieBreak: TieBreak,
): Outcome {
  const [s0, s1] = scores;
  if (s0 !== s1) return { kind: 'win', winner: s0 > s1 ? 0 : 1 };
  if (tieBreak === 'first') return { kind: 'win', winner: 0 };
  if (tieBreak === 'second') return { kind: 'win', winner: 1 };
  if (tieBreak === 'none') return { kind: 'draw' };

  const [m0, m1] = moveCounts;
  if (m0 !== m1) return { kind: 'win', winner: m0 < m1 ? 0 : 1 };
  return { kind: 'draw' };
}

function scoringOutcome(state: ScoringState, grid: Grid): Outcome | null {
  return hasAnyMove(state, grid) ? null : rankOf(state.scores, state.moveCounts, state.tieBreak);
}

function scoringFastPlayout(state: ScoringState, grid: Grid): FastPlayoutRunner {
  return fastPlayoutEngine(grid, state, {
    lockWhen: state.lockWhen,
    lockRoute: state.lockRoute,
    crossLines: state.crossLines,
    initialScore: () => state.scores,
    initialCounts: () => state.moveCounts,
    gameOver: (score, counts) => rankOf(score, counts, state.tieBreak),
  });
}

function scoringApply(state: ScoringState, grid: Grid, move: Move): ScoringState {
  const actor = state.current;
  const cells = placeMark(state, grid, move);
  const scores: [number, number] = [state.scores[0], state.scores[1]];
  scores[actor] += countOwnedThrough(cells, grid, move.board, move.cell, actor, state.crossLines);
  const moveCounts: [number, number] = [state.moveCounts[0], state.moveCounts[1]];
  moveCounts[actor] += 1;

  const placed: LockedState = { cells, lockWhen: state.lockWhen };
  return {
    grid,
    cells,
    scores,
    moveCounts,
    nextBoard: nextBoardAfter(placed, grid, state.routes[move.cell]!, state.lockRoute),
    routes: state.routes,
    current: actor === 0 ? 1 : 0,
    opening: null,
    lockWhen: state.lockWhen,
    lockRoute: state.lockRoute,
    crossLines: state.crossLines,
    tieBreak: state.tieBreak,
  };
}

function scoredLines(state: ScoringState, grid: Grid): GridLine[] {
  const out: GridLine[] = [];
  for (let b = 0; b < grid.boards; b++) out.push(...completedLines(state.cells, grid, asBoardId(b)));
  return out;
}

function scoringView(state: ScoringState, grid: Grid, selectable: readonly number[]): ViewModel {
  return {
    cells: state.cells,
    boardOwners: new Array<Player | null>(grid.boards).fill(null),
    boardDrawn: new Array<boolean>(grid.boards).fill(false),
    boardLocked: boardLocks(state, grid),
    selectable,
    ...(state.crossLines ? { flatLines: completedFlatLines(state.cells, grid) } : { lines: scoredLines(state, grid) }),
  };
}

function scoringInfo(state: ScoringState, _: Grid, outcome: Outcome | null): RuleInfo {
  return {
    kind: 'versus',
    title: '积分',
    values: state.scores,
    decision: outcome?.kind === 'win' && state.scores[0] === state.scores[1]
      ? state.tieBreak === 'moves' ? '同分，用子更少' : TIE_BREAK_SUMMARY[state.tieBreak][0]
      : undefined,
    curves: [
      {
        label: '分差',
        value: state.scores[0] - state.scores[1],
        axis: 'right',
        centered: true,
      },
    ],
  };
}

const TIE_BREAK_SUMMARY: Readonly<Record<TieBreak, readonly string[]>> = {
  moves: ['用子少者胜'],
  first: ['同分先手胜'],
  second: ['同分后手胜'],
  none: ['同分即和棋'],
};

export const scoringRule = withAIs<ScoringState>({
  meta: {
    id: 'scoring-uttt',
    name: '积分规则',
    version: '1.0.0',
    description: '每条连线得 1 分，一步可得多分。终局时积分高者胜。',
  },
  settings: () => SCORING_SETTINGS,
  defaults: () => withDefaults(SCORING_SETTINGS, {}),
  grid: resolveGrid,
  create(settings) {
    return {
      ...MECHANICS.create(settings),
      scores: [0, 0],
      moveCounts: [0, 0],
      crossLines: settings['crossLines'] === true || settings['crossLines'] === 'true',
      tieBreak: tieBreakOf(settings['tieBreak']),
    };
  },
  legal: legalMoves,
  apply: scoringApply,
  outcome: scoringOutcome,
  fastPlayout: scoringFastPlayout,
  current: (state) => state.current,
  view: scoringView,
  info: scoringInfo,
  maxMoves: (_state, grid) => grid.boards * grid.cells,

  movesPlayed: (state) => state.moveCounts[0] + state.moveCounts[1],
  symmetryGroups: (state, grid, legal) => quotientGroups(grid, legal, symmetryMask(grid, state)),

  describeSettings(values: Settings): string {
    const cross = values['crossLines'] === true || values['crossLines'] === 'true';
    return MECHANICS.describe(values, '积分制', ...(cross ? ['跨宫连线'] : []),
      ...TIE_BREAK_SUMMARY[tieBreakOf(values['tieBreak'])]);
  },
}, minimaxAi, '模拟多种走法直到结算，按积分和同分判定统计胜负。');
