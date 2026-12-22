import type { Move, Outcome, Player, RuleInfo, Rng, Settings, SettingDef, ViewModel } from './types';
import type { Grid } from './grid';
import type { FastPlayoutRunner } from './rules/playout';

interface RuleMeta {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
}

export interface Rule<S> {
  readonly meta: RuleMeta;

  settings(): readonly SettingDef[];
  defaults(): Settings;

  grid(settings: Settings): Grid;

  create(settings: Settings): S;

  legal(s: S, grid: Grid): readonly Move[];

  apply(s: S, grid: Grid, m: Move): S;

  outcome(s: S, grid: Grid): Outcome | null;

  fastPlayout?(s: S, grid: Grid): FastPlayoutRunner;

  current(s: S): Player;

  view(s: S, grid: Grid, selectable: readonly number[]): ViewModel;

  info?(s: S, grid: Grid, outcome: Outcome | null): RuleInfo | null;

  maxMoves?(s: S, grid: Grid): number;

  movesPlayed?(s: S, grid: Grid): number;

  symmetryGroups?(s: S, grid: Grid, legal: readonly Move[]): readonly (readonly Move[])[];

  describeSettings(values: Settings): string;
  readonly ais: readonly AIFactory[];
}

export interface SearchRequest {
  readonly aiId: string;
  readonly settings: Settings;
  readonly state: unknown;
  readonly player: Player;
}

export interface AISearchContext {

  run?(request: SearchRequest): Promise<Move>;
  readonly note?: (text: string) => void;
}

export interface AIInstance {
  selectMove(state: unknown, player: Player): Move;

  selectMoveAsync?(state: unknown, player: Player): Promise<Move>;
}

export interface AIFactory {
  readonly local?: boolean;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  settings(): readonly SettingDef[];

  create(settings: Settings, context?: AISearchContext, rng?: Rng): AIInstance;
}

export type AnyRule = Rule<unknown>;
