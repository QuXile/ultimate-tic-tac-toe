#include "search.hpp"
#include "neural.hpp"
#include "review.hpp"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

EXPORT(input) Request *input() { return &request; }
EXPORT(output) Reply *output() { return &reply; }
EXPORT(setup) void setup() { initialize(); }
EXPORT(search) int search(double exploration, int batch, double temperature, int timed, int path) {
  review::tableSize = 0;
  continuation = path;
  return run(exploration, batch, temperature, timed);
}

EXPORT(analyze) int analyze(int goal, int reuse, int move, int low, int high, int least, int most) {
  return review::run(review::Goal(goal), reuse, move, {low, high, {least, most}});
}
EXPORT(frontier) review::Trail *frontier() { return &review::trail; }
EXPORT(distances) StepProof *distances() { return proofs; }

EXPORT(candidates) int candidates(int neuralSearch, int prior) {
  grid.configure();
  Turn t;
  Local boards[BOARDS];
  t.load(boards);
  rootMoves.list(t);
  const bool wins = tactics(rootMoves, t, boards, neuralSearch);
  for (int i = 0; i < rootMoves.count; ++i) {
    const int m = rootMoves.items[i];
    neural::moves[i] = m;
    if (prior) neural::policy[m] = float(rootPrior(m, t, boards)) / 1024.f;
  }
  return neuralSearch && wins ? -rootMoves.count : rootMoves.count;
}

template<class Board> static int evaluateLeaf() {
  Board board;
  board.init();
  return board.estimate();
}

EXPORT(evaluate) int evaluate() {
  if (!request.valid() || !request.supportsMinimax(request.profile())) return -INF;
  grid.configure();
  switch (request.kernel(grid.profile)) {
    case Standard: return evaluateLeaf<standard::Board>();
    case Scoring: return evaluateLeaf<points::Board>();
    default: return evaluateLeaf<leadCross::Board>();
  }
}

EXPORT(neuralStart) int neuralStart(u32 seed, int path, double c, int limit) {
  review::tableSize = 0;
  return neural::start(seed, path, c, limit);
}
EXPORT(neuralRemap) int *neuralRemap() { return neural::remap; }
EXPORT(neuralMoves) int *neuralMoves() { return neural::moves; }
EXPORT(neuralPolicy) float *neuralPolicy() { return neural::policy; }
EXPORT(neuralVisit) int neuralVisit(int n, int hasPrior, double value, double draw, double c, int more, int evaluate) {
  return neural::visit(n, hasPrior, value, draw, c, more, evaluate);
}
EXPORT(neuralFinish) double *neuralFinish(double temperature) { return neural::finish(temperature); }
EXPORT(neuralRead) double *neuralRead() { return neural::read(); }
EXPORT(neuralSteps) void neuralSteps() {
  proofs[0] = {};
  proofs[0].narrow(neural::distance(neural::nodes[0], 0));
  proofs[0].complete = !neural::nodes[0].proof;
}
