export type Player = 0 | 1;

export function other(player: Player): Player {
  return player === 0 ? 1 : 0;
}

export type BoardId = number & { readonly __boardId: unique symbol };

export type CellId = number & { readonly __cellId: unique symbol };

export type FlatIndex = number & { readonly __flatIndex: unique symbol };

export function asBoardId(n: number): BoardId {
  return n as BoardId;
}

export function asCellId(n: number): CellId {
  return n as CellId;
}

export function asFlatIndex(n: number): FlatIndex {
  return n as FlatIndex;
}

export interface Move {
  readonly board: BoardId;
  readonly cell: CellId;
}

export type Outcome =
  | { readonly kind: 'win'; readonly winner: Player }
  | { readonly kind: 'draw' }
  | { readonly kind: 'aborted'; readonly reason: string };

// 0 为空格，棋子值为玩家编号加一。
export type Mark = 0 | 1 | 2;

export type SettingValue = string | number | boolean;
export type Settings = Readonly<Record<string, SettingValue>>;

type SettingType = 'bool' | 'int' | 'float' | 'select' | 'text';

interface SettingOption {
  readonly value: SettingValue;
  readonly label: string;
}

type SettingDescription = string | ((value: SettingValue, values: Settings) => string);

export interface SettingDef {
  readonly key: string;
  readonly label: string;
  readonly type: SettingType;
  readonly default: SettingValue;
  readonly description?: SettingDescription;
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly SettingOption[];
  readonly validate?: (value: SettingValue, values: Settings) => string | null;
  readonly visibleWhen?: (values: Settings) => boolean;
}

export interface AISeat {
  readonly kind: 'ai';
  readonly aiId: string;
  readonly settings: Settings;
}

export type Seat = { readonly kind: 'human' } | AISeat;

export type Seats = readonly [Seat, Seat];

export interface GridLine {
  readonly board: BoardId;
  readonly from: CellId;
  readonly to: CellId;
  readonly player: Player;
}

// 宫间连线使用整盘的行优先坐标。
export interface FlatLine {
  readonly from: FlatIndex;
  readonly to: FlatIndex;
  readonly player: Player;
}

export type BoardBan = Player | 'both' | 'full' | null;

export interface ViewModel {
  readonly cells: readonly Mark[];
  readonly boardOwners: readonly (Player | null)[];
  readonly boardBan: readonly BoardBan[];
  readonly endReason?: string;
  readonly selectable: readonly number[];
  readonly lines?: readonly GridLine[];
  readonly flatLines?: readonly FlatLine[];
}

export interface RuleCurve {
  readonly label: string;
  readonly value: number;
  readonly player?: Player;
  readonly axis?: 'left' | 'right';
  readonly centered?: boolean;
}

export interface RuleInfo {
  readonly title: string;
  readonly values: readonly [number, number];
  readonly extra?: { readonly title: string; readonly values: readonly [number, number] };
  readonly decision?: string;
  readonly curves?: readonly RuleCurve[];
}

export interface Rng {
  next(): number;
  int(maxExclusive: number): number;
  snapshot?(): number;
  restore?(state: number): void;
}

export interface NeuralEvaluation {
  readonly model: string;
  readonly mode: 'value' | 'puct' | 'verify';
  readonly visits: number;
  readonly exploration: number;
}

export interface WinRateBudget {
  readonly strategy?: string;
  readonly playouts: number;
  readonly timeLimitMs: number;
  readonly movePlayouts?: number;
  readonly neural?: NeuralEvaluation;
}

export interface FairnessTally {
  readonly wins: readonly [number, number];
  readonly draws: number;
  readonly playouts: number;
  readonly plies: number;
  readonly elapsedMs: number;
  readonly batches?: { count: number; scatter: readonly [number, number, number] };
}

export interface SimulationEstimate extends FairnessTally {
  readonly truncated: boolean;
  readonly decided: boolean;
  readonly engine?: 'mcts' | 'duel' | 'random' | 'verify';
  readonly movePlayouts?: number;
  readonly neural?: NeuralEvaluation;
  readonly q?: readonly [number, number];
  readonly nodes?: number;
}

export interface ModelPrediction {
  readonly engine: 'value' | 'puct';
  readonly model: string;
  readonly probabilities: readonly [x: number, draw: number, o: number];
  readonly visits: number;
  readonly proven: boolean;
  readonly opening?: Move;
  readonly openings?: {
    readonly symmetric: boolean;
    readonly choices: readonly { move: Move; probabilities: ModelPrediction['probabilities'] }[];
  };
  readonly elapsedMs: number;
  readonly decided: false;
  readonly playouts: 0;
}

export type WinRateEstimate = SimulationEstimate | ModelPrediction;
