#define UTTT_RULES_ONLY
#include "game.hpp"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

static Moves moves;
static int slots[MOVES * 4 * 5];

EXPORT(input) Request *input() { return &request; }
EXPORT(output) int *output() { return slots; }
EXPORT(profile) int profile() { return request.profile(); }
EXPORT(kernel) int kernel() { return request.kernel(request.profile()); }
EXPORT(mctsFeatures) int mctsFeatures(int estimate) { return request.mctsFeatures(request.profile(), estimate); }
EXPORT(proofFeatures) int proofFeatures(int nodes) { return request.proofFeatures(nodes); }
EXPORT(start) int start(int n) {
  int mask = 0;
  for (int i = 0; i < n; ++i) if (request.opening[i]) mask |= 1 << i;
  return mask && !(mask & (mask - 1)) ? first(mask) : n;
}
EXPORT(play) int play(int b, int c) {
  grid.configure();
  return playChecked(b, c, slots);
}
EXPORT(legal) int legal() {
  grid.configure();
  Turn t;
  t.load();
  moves.list(t);
  __builtin_memcpy(slots, moves.items, moves.count * sizeof(int));
  return moves.count;
}
EXPORT(symmetry) int symmetry() {
  grid.configure();
  const int mask = symmetryMask();
  for (int m = 0; m < grid.n * grid.n; ++m) slots[m] = representativeOf(mask, m);
  return mask;
}
EXPORT(images) int images(int cols, int rows, int b, int c) {
  const int count = cols == rows ? 8 : 4;
  for (int t = 0; t < count; ++t)
    slots[t] = transform(cols, rows, t, b) * cols * rows + transform(cols, rows, t, c);
  return count;
}
EXPORT(lines) int lines(int cols, int rows, int k, int flat) {
  const int w = flat ? cols * cols : cols, h = flat ? rows * rows : rows;
  return linesOf(w, h, k, [&](int i, int at, int stride) {
    for (int j = 0; j < k; ++j, at += stride)
      slots[i * k + j] = flat ? cellOf(cols, rows, at) : at;
  });
}

EXPORT(connections) int connections() {
  grid.configure();
  int n = 0;
  if (request.crossK) {
    for (int i = 0; i < grid.flat; ++i) {
      if (!grid.spans[i]) continue;
      const int *line = grid.slots + i * grid.crossK;
      if (const int mark = lineMark(line)) {
        slots[n++] = line[0];
        slots[n++] = line[grid.crossK - 1];
        slots[n++] = mark - 1;
      }
    }
  }
  for (int b = 0; b < grid.n; ++b) {
    Local board;
    board.load(b);
    for (int i = 0; i < grid.count; ++i) {
      const int mask = grid.lines[i];
      const int p = (mask & board.marks[0]) ? 0 : 1;
      if ((mask & board.marks[p]) != mask) continue;
      slots[n++] = b * grid.n + first(mask);
      slots[n++] = b * grid.n + 31 - __builtin_clz(mask);
      slots[n++] = p;
    }
  }
  return n;
}
