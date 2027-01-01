import type { Position } from './engine';
import type { Move, Outcome, Player, RuleInfo, Rng, Settings, SettingDef, ViewModel } from './types';
import type { Grid } from './grid';
import type { Predictor } from './ai/neural/graph';

interface RuleMeta {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
}

export interface Rule {
  readonly meta: RuleMeta;

  settings(): readonly SettingDef[];
  defaults(): Settings;

  grid(settings: Settings): Grid;

  create(settings: Settings): Position;

  legal(s: Position, grid: Grid): readonly Move[];

  apply(s: Position, grid: Grid, m: Move): Position;

  outcome(s: Position, grid: Grid): Outcome | null;

  current(s: Position): Player;

  view(s: Position, grid: Grid, selectable: readonly number[]): ViewModel;

  info?(s: Position, grid: Grid, outcome: Outcome | null): RuleInfo | null;

  maxMoves?(s: Position, grid: Grid): number;

  movesPlayed?(s: Position, grid: Grid): number;

  symmetryGroups?(s: Position, grid: Grid, legal: readonly Move[]): readonly (readonly Move[])[];

  describeSettings(values: Settings): string;
  readonly ais: readonly AIFactory[];
}

export interface SearchRequest {
  readonly aiId: string;
  readonly settings: Settings;
  readonly ruleSettings?: Settings;
  readonly state: Position;
  readonly player: Player;
}

export interface AISearchContext {
  readonly cache?: object;
  run?(request: SearchRequest): Promise<Move>;
  loadModel?(id: string): Promise<Predictor>;
  readonly note?: (text: string) => void;
}

export interface AIInstance {
  selectMove(state: Position, player: Player): Move | Promise<Move>;
}

export interface AIFactory {
  readonly local?: boolean;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  settings(): readonly SettingDef[];

  create(settings: Settings, context?: AISearchContext, rng?: Rng): AIInstance;
}
