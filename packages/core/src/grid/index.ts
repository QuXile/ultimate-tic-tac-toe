export type { BoardId, CellId, FlatIndex, GridLine, Mark, Move, Player } from '../types';
export { asBoardId, asCellId, asFlatIndex } from '../types';

export type { Grid } from './geometry';
export { flatIndex, isBoardFull } from './geometry';

export {
  boardLineCursor,
  completedFlatLines,
  completedLines,
  countOwnedThrough,
  flatCellIndexes,
  flatLineTable,
  hasLineThrough,
  linePeers,
  linesOf,
  macroLinesThrough,
} from './lines';

export {
  EMPTY,
  MAX_SIDE,
  MAX_CELLS,
  MAX_MOVES,
  MOVE_BY_CODE,
  moveCode,
  cellIndex,
  decodeMove,
  describeMove,
  encodeMove,
  inGrid,
  markOf,
  moveAt,
  ordinalOf,
} from './marks';

export { GRID_SETTINGS, describeGridSettings, resolveGrid } from './settings';
