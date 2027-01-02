import { asBoardId, asCellId, flatIndex, symmetricPositions, type Grid } from '@uttt/core';

// 规则按宫、格编号，指针和方向键按整张图的行列移动。
export function heatSquares(grid: Grid) {
  const width = grid.cols ** 2;
  const cells = [], byLocation: number[] = [];
  for (let i = 0; i < grid.boards * grid.cells; i++) {
    const board = Math.floor(i / grid.cells), cell = i % grid.cells;
    const n = flatIndex(grid, asBoardId(board), asCellId(cell));
    const x = n % width, y = Math.floor(n / width);
    byLocation[n] = i;
    cells.push({ board, cell, x, y, box: `M${x} ${y}h1v1h-1Z` });
  }
  return { cells, byLocation, width, height: grid.rows ** 2 };
}

type Squares = ReturnType<typeof heatSquares>;

export function included(squares: Squares, masks: readonly number[], index: number) {
  const { board, cell } = squares.cells[index]!;
  return !!(masks[board]! & 1 << cell);
}

// 只描选区朝外的边。连续边合成一段，凸角内收、凹角延长，包住孔洞并分开对角相邻的格。
export function selectionPaths({ cells, width, height }: Squares, masks: readonly number[]) {
  const stride = width + 2;
  const occupied = new Uint8Array(stride * (height + 2));
  for (const { board, cell, x, y } of cells) {
    if (masks[board]! & 1 << cell) occupied[(y + 1) * stride + x + 1] = 1;
  }
  const paths = { edge: '', inner: '' };
  for (const horizontal of [true, false]) {
    const length = horizontal ? width : height, depth = horizontal ? height : width;
    const step = horizontal ? 1 : stride, across = horizontal ? stride : 1;
    for (let row = 0; row < depth; row++) for (const side of [-1, 1]) {
      const first = stride + 1 + row * across;
      const exposed = (i: number) => occupied[first + i * step] && !occupied[first + i * step + side * across];
      const edge = row + (side < 0 ? 0 : 1);
      for (let i = 0; i < length;) {
        if (!exposed(i)) { i++; continue; }
        const start = i;
        do { i++; } while (i < length && exposed(i));
        const segment = (inset: number) => {
          const a = start + (occupied[first + (start - 1) * step] ? -inset : inset);
          const b = i + (occupied[first + i * step] ? inset : -inset);
          const offset = edge - side * inset;
          return horizontal ? `M${a} ${offset}H${b}` : `M${offset} ${a}V${b}`;
        };
        paths.edge += segment(.1);
        paths.inner += segment(.17);
      }
    }
  }
  return paths;
}

export function paintStroke(grid: Grid, squares: Squares, masks: readonly number[],
    from: number, to: number, add: boolean, symmetry: boolean) {
  const next = masks.slice();
  let { x, y } = squares.cells[from]!;
  const end = squares.cells[to]!;
  const dx = Math.abs(end.x - x), dy = Math.abs(end.y - y);
  // 两次指针事件之间按格心连线依次穿过网格。恰好经过交点时只选对角格。
  let horizontal = dy, vertical = dx;
  for (;;) {
    const index = squares.byLocation[y * grid.cols ** 2 + x]!;
    const { board, cell } = squares.cells[index]!;
    for (const pos of symmetry ? symmetricPositions(grid, board, cell) : [index]) {
      const b = Math.floor(pos / grid.cells), bit = 1 << (pos % grid.cells);
      next[b] = add ? next[b]! | bit : next[b]! & ~bit;
    }
    if (x === end.x && y === end.y) return next;
    const step = horizontal - vertical;
    if (step <= 0) { x += Math.sign(end.x - x); horizontal += 2 * dy; }
    if (step >= 0) { y += Math.sign(end.y - y); vertical += 2 * dx; }
  }
}
