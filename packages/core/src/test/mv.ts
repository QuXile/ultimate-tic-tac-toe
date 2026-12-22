import type { Move } from '../types';
import { asBoardId, asCellId } from '../types';

export function mv(board: number, cell: number): Move {
  return { board: asBoardId(board), cell: asCellId(cell) };
}
