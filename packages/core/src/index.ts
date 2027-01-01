export type {
  AISeat,
  BoardBan,
  FairnessTally,
  FlatLine,
  GridLine,
  Mark,
  ModelPrediction,
  Move,
  Outcome,
  Player,
  RuleCurve,
  RuleInfo,
  Seat,
  Seats,
  SettingDef,
  SettingValue,
  Settings,
  SimulationEstimate,
  ViewModel,
  WinRateBudget,
  WinRateEstimate,
} from './types';

export { asBoardId, asCellId } from './types';

export type { AIFactory, AIInstance, Rule as AnyRule } from './rule';

export {
  cellIndex,
  decodeMove,
  describeMove,
  flatIndex,
  EMPTY,
  linesOf,
  markOf,
  ordinalOf,
  resolveGrid,
  type Grid,
} from './grid';

export { checkSettings, describeSetting, withDefaults } from './settings';
export { matchConfig, validateConfig } from './config';

export {
  activeOf,
  assertArchive,
  atBranchEnd,
  atLiveEnd,
  branchLength,
  branchMoves,
  branchOptions,
  branchPath,
  createArchive,
  descendantsOf,
  FALLBACK_MAX_MOVES,
  forkPoint,
  isReviewing,
  isTrial,
  isTrialName,
  MAX_NOTE_LENGTH,
  noteKeyAfter,
  optionOn,
  ROOT_BRANCH,
  sameArchiveContent,
  sameLine,
  seatsAt,
  swappedSeats,
  withSeat,
  type Archive,
  type MatchConfig,
  type Option,
} from './archive';

export { branchEndPosition, branchOutcome, branchPositions, declaredMaxMoves, outcomeAt, position } from './fold';

export { play, undoPlan } from './edit';

export { createRng, randomRng, randomUint32 } from './rng';

export {
  budgetIsOff,
  addTally,
  ci95,
  decidedRate,
  drawRateOf,
  emptyTally,
  estimateWinRate,
  fairnessRates,
  MAX_PLAYOUTS, winRateOf,
} from './winRate';

export { formatCount, formatElapsed, formatElapsedExact, formatMargin, formatPercent1, percent1 } from './format';
export { EVALUATIONS, FAIRNESS_BATCH } from './evaluation';

export {
  APP_SETTINGS,
  CANDIDATE_MARKS,
  HINT_SETTINGS,
  MATCH_SETTINGS,
  ROOM_SETTINGS,
  VIEW_SETTINGS,
  appSettingDefaults,
  normalizeAppSetting,
  normalizeAppSettings,
  resolveAppSettings,
  roomOptions,
  type RoomOptions,
} from './appSettings';

export { movePlan, evaluatePosition, type EstimateRequest, type ModelLoader } from './ai/tasks';
export { runSearchWorker, type WorkerScope } from './host/worker';
export { AIWorkerPool } from './host/aiWorkerPool';
export {
  WorkerAIHost,
  WorkerEstimateHost,
  WorkerRatingHost,
  type EstimateHandle,
  type EstimateHost,
  type WorkerChannel,
} from './host/workerHost';

export type { AIHost } from './aiHost';
export { DEFAULT_MOVE_DELAY_MS, Session, nextRound, previewPosition, snapshotOf } from './session';
export type { ActionResult, RunMode, SessionProgress, Snapshot } from './session';

export { checkVersion, loadArchive, saveArchive, unpack, validateArchive, type SavedGame } from './storage/save';
export {
  addSave,
  EMPTY_SAVE_LIST,
  parseSaves,
  serializeSaves,
  PREFS_KEY,
  removeSaves,
  sameSaveVersion,
  saveRow,
  SAVES_KEY,
  STORAGE_PREFIX,
  setActiveSave,
  type SaveList,
  type SaveRow,
} from './storage/persist';

export { initializeRules } from './mechanics/kernel';
export { ANY_OPENING, OPENING_PATTERNS, openingLabel, openingMasks, customOpening } from './mechanics/opening';
export { symmetricPositions } from './mechanics/symmetry';
export { ROUTE_PRESETS, routingOf, customRouting, routingName } from './mechanics/routing';
export { gameRule, ruleById, metricCounts } from './rules';
export type { Position } from './engine';
export {
  OWNERSHIP, METRICS, METRIC_KEYS, FALLBACK, WEIGHTS, GOALS, readRanking, goalsOf, goalsSummary, victoryLabels, scoring, ownershipBan,
  type Goals, type Metric,
} from './mechanics/goals';
export {
  STRATEGIES, resourcesFor, strategySetting, strategyIssue, strategyStatus, searchProfile, specializedStrategy, resolveStrategy, calibrationOf,
  type SearchProfile, type Strategy, type StrategyFamily, type StrategyStatus, type AiPurpose, type Resource,
} from './ai/strategy';

export {
  BUILTIN_PRESETS,
  presetById,
  aiRuleId,
  diffSettings,
  presetNameError,
  aiPresetFor,
  ruleName,
  presetSettings,
  PRESET_NAME_MAX,
  type NamedPreset,
} from './presets';

export { resolveAiSettings } from './ai';
export { AI_LEVELS, STRONGEST, levelSettings, modelExploration } from './ai/util';
export { CALIBRATION_MIN, CALIBRATION_MAX, calibrationFor, calibrateMcts, type Calibration } from './ai/calibration';
export {
  byEstimate, GRADE_NAMES, LOSS_LIMITS, projectAnalysis, proofAnalysis, proofReached, refineAnalysis, retainProofs, type Probabilities, assessMoves, assessMove, propagateProofs, type Assessment, type AiAssessment, type AiGrade, type Grade, type RatedStep,
  type Proof, type ProofGoal, type RatingMethod, type RatingOptions, type RatingPolicy, type RatingCandidate, type RatingAnalysis,
} from './review';
export { mergeDistance, optimalDistance, afterMove, type Distance } from './distance';
export { PROOF_FEATURES, proofFeatures } from './mechanics/kernel';
export { mctsTreeBytes } from './ai/mcts';
export { availableModels, resolveModel, resolveEvaluation, evaluationIssue, matchIssue, modelIssue, seatIssue, supportsModelPreset, type ModelHeads, type ModelSet, type ModelSupport } from './ai/models';
export { builtinPredictor } from './ai/neural/inference';
export { graphEncoder, GRAPH_WIDTH, type GameGraph, type Predictor } from './ai/neural/graph';
