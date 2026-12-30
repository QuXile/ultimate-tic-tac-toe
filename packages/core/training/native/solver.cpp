#include <cstdio>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
#include "../../native/search.hpp"
#include "../../native/review.hpp"
#include "selfplay_board.hpp"

struct Task {
  uint8_t moves[81], length, extra, pad;
  u32 seed;
};
struct Solved {
  uint8_t frame[200], value[81], solved, ply, pad;
  u32 nodes;
};
static_assert(sizeof(Task) == 88 && sizeof(Solved) == 288);

static bool solve(const Task &task, Solved &out) {
  if (task.length > 81) return false;
  Board board;
  Rng rng{task.seed};
  for (int i = 0; i < task.length + task.extra; ++i) {
    int m;
    if (i < task.length) {
      m = task.moves[i];
      if (m >= 81 || !(board.Turn::legal() & (1 << (m / 9))) || !(board.boards[m / 9].empty() & (1 << (m % 9)))) return false;
    } else {
      int moves[81], count = board.legal(moves);
      m = moves[rng.sample(count)];
    }
    if (board.play(m)) return i >= task.length;
  }
  if (grid.scoring && board.next >= 9) return false;
  board.pack(out.frame);
  out.ply = board.ply;
  int moves[81];
  reply.count = board.legal(moves);
  reply.nodes = reply.timedOut = 0;
  for (int i = 0; i < reply.count; ++i) reply.children[i][0] = moves[i];

  // 与网页「仅胜负」共用求解器。训练标签要求所有候选都有证明。
  review::Solver solver;
  static_cast<Turn &>(solver.state) = board;
  std::copy_n(board.boards, 9, solver.state.boards);
  solver.solve(review::OutcomeOnly);
  out.nodes = reply.nodes;
  for (int i = 0; i < reply.count; ++i) {
    const auto &c = reply.children[i];
    if (c[1] != c[2]) return true;
    out.value[c[0]] = 2 - c[1];
  }
  out.solved = 1;
  return true;
}

int main(int argc, char **argv) {
  if (argc != 2) return 1;
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  initialize();
  int input[sizeof(request)/sizeof(int)];
  if (std::fread(input, sizeof(input), 1, stdin) != 1 || !prepareGame(input, sizeof(input)/sizeof(int))) return 5;
  if ((request.work = std::atoi(argv[1])) <= 0) return 1;
  Task task;
  while (std::fread(&task, 1, sizeof(task), stdin) == sizeof(task)) {
    Solved out{};
    if (!solve(task, out)) return 2;
    if (std::fwrite(&out, sizeof(out), 1, stdout) != 1) return 3;
  }
  return std::ferror(stdin) ? 4 : 0;
}
