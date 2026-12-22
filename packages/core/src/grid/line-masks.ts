/** 单宫至多 25 格，一方占用的格组成一个位集。宏观棋盘使用同一份线表。 */
import { gridKey, type Grid } from './geometry';
import { linesOf } from './lines';

export interface LineMasks {
  potential?: Int16Array;
  readonly all: Int32Array;
  readonly through: readonly Int32Array[];
  readonly completions: Uint16Array | null;
  readonly openLines: Uint16Array | null;
  readonly scores: Uint8Array | null;
}

// Worker 消息会复制 Grid，按几何复用表。
const cache = new Map<number, LineMasks>();

export function lineMasks(grid: Grid): LineMasks {
  const key = gridKey(grid.cols, grid.rows, grid.k);
  const cached = cache.get(key);
  if (cached) return cached;
  const all = Int32Array.from(linesOf(grid), line => line.reduce((value, at) => value | (1 << at), 0));
  const through = Array.from({ length: grid.cells }, (_, at) => all.filter(line => (line & (1 << at)) !== 0));

  // 小盘的单方占用组合不多。更大的棋盘逐步更新威胁，避免建表。
  const size = grid.cells <= 16 ? 1 << grid.cells : 0;
  const completions = size ? new Uint16Array(size) : null;
  const openLines = size ? new Uint16Array(size) : null;
  const scores = size ? new Uint8Array(size) : null;
  if (completions && scores && openLines) {
    for (let mask = 0; mask < size; mask++) {
      let available = 0;
      let wins = 0;
      let complete = 0;
      for (const line of all) {
        const missing = line & ~mask;
        if (missing === line) available |= line;
        if (missing === 0) complete++;
        else if ((missing & (missing - 1)) === 0) wins |= missing;
      }
      openLines[mask] = available;
      completions[mask] = wins;
      scores[mask] = complete;
    }
  }
  const result = { all, through, completions, scores, openLines };
  cache.set(key, result);
  return result;
}

/** 下一子可成线的空格。对方的棋子通过空格掩码排除。 */
export function winningCells(table: LineMasks, marks: number, empty: number): number {
  if (table.completions) return table.completions[marks]! & empty;
  let wins = 0;
  const lines = table.all;
  for (let i = 0; i < lines.length; i++) {
    const missing = lines[i]! & ~marks;
    if ((missing & (missing - 1)) === 0) wins |= missing;
  }
  return wins & empty;
}

/** 已落下 at 这一手。只统计新成的线，因此之前完成的线不会重复记分。 */
export function newLines(table: LineMasks, marks: number, at: number): number {
  if (table.scores) return table.scores[marks]! - table.scores[marks ^ (1 << at)]!;
  const lines = table.through[at]!;
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if ((marks & line) === line) n++;
  }
  return n;
}
