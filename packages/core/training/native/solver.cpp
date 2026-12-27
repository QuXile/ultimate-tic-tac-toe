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

// 限定为默认标准规则。表中逐宫比较完整占位，碰撞只会替换记录。
struct Exact {
  struct Entry {
    uint16_t code[9];
    int stamp;
    int8_t next, side, lower, upper;
  };
  inline static Entry table[32768];
  int stamp = 0, nodes = 0;
  bool aborted = false;

  int after(const Board &s, int m, int alpha, int beta) {
    Board child = s;
    const int result = child.play(m);
    if (result) return result == 3 ? 0 : (result == s.side + 1 ? 1 : -1);
    return -search(child, -beta, -alpha);
  }

  int search(const Board &s, int alpha, int beta) {
    if (++nodes > request.cap) { aborted = true; return 0; }
    if (s.winMove() >= 0) return 1;
    const int side = s.side, open = s.open[side];
    if (!grid.macroLines(s.own[side] | open)) {
      if (alpha >= 0 || !grid.macroLines(s.own[side ^ 1] | open)) return 0;
    } else if (beta <= 0 && !grid.macroLines(s.own[side ^ 1] | open)) return 0;
    Entry key{};
    u32 hash = s.next;
    for (int i = 0; i < 9; ++i) {
      // 已归属或中立满宫不再参与宫内战术。
      const int flag = 1 << i;
      const auto &b = s.boards[i];
      key.code[i] = open & flag ? pow3code(b) : 19683 + !!(s.own[0]&flag) + 2*!!(s.own[1]&flag);
      hash = (hash ^ key.code[i]) * 16777619u;
    }
    auto &entry = table[(hash ^ (hash >> 16)) & 32767];
    if (entry.stamp == stamp && entry.side == side && entry.next == s.next &&
        !std::memcmp(entry.code, key.code, sizeof(key.code))) {
      if (entry.lower == entry.upper || entry.lower >= beta) return entry.lower;
      if (entry.upper <= alpha) return entry.upper;
      alpha = max(alpha, int(entry.lower));
      beta = min(beta, int(entry.upper));
    }
    const int lo = alpha;
    int best = -1;
    // 先试拿宫和挡住对方的落点，再遍历其他应手。
    int moves[81], count = 0, end = 81;
    for (int boards = s.Turn::legal(); boards; boards &= boards - 1) {
      const int b = first(boards);
      const auto &l = s.boards[b];
      const int urgent = l.wins(side) | l.wins(side^1);
      for (int bits = l.empty(); bits; bits &= bits-1) {
        const int c = first(bits);
        moves[urgent & (1<<c) ? count++ : --end] = 9*b+c;
      }
    }
    for (int i = 0; i < 81;) {
      if (i == count) i = end;
      if (i == 81) break;
      const int v = after(s, moves[i++], alpha, beta);
      if (aborted) return 0;
      best = max(best, v);
      if (best >= beta) break;
      alpha = max(alpha, best);
    }
    key.next = s.next;
    key.stamp = stamp;
    key.side = side;
    key.lower = best <= lo ? -1 : best;
    key.upper = best >= beta ? 1 : best;
    entry = key;
    return best;
  }

  static int pow3code(const Local &b) {
    static const auto codes = []{
      std::array<int, 512> a{};
      for (int i=1;i<512;++i) a[i]=a[i>>1]*3+(i&1);
      return a;
    }();
    return codes[b.marks[0]] + codes[b.marks[1]]*2;
  }
};

static bool solve(points::Engine &engine, const Task &task, Solved &out) {
  request.ply = request.side = 0;
  request.next = 9;
  request.open[0] = request.open[1] = grid.full;
  memset(request.marks, 0, 81 * sizeof(int));
  Board board;
  Rng rng{task.seed};
  for (int i = 0; i < task.length + task.extra; ++i) {
    int m;
    if (i < task.length) {
      m = task.moves[i];
      if (m >= 81 || !(board.Turn::legal() & (1 << (m / 9))) || request.marks[m]) return false;
    } else {
      int moves[81], count = board.legal(moves);
      m = moves[rng.sample(count)];
    }
    request.marks[m] = board.side + 1;
    if (board.play(m)) return i >= task.length;
  }
  if (grid.scoring && board.next >= 9) return false;
  board.pack(out.frame);
  out.ply = request.ply = board.ply;
  request.next = board.next;
  request.side = board.side;
  if (!grid.scoring) {
    static Exact exact;
    exact.nodes = 0;
    exact.aborted = false;
    ++exact.stamp;
    int moves[81], n = board.legal(moves);
    for (int i = 0; i < n && !exact.aborted; ++i)
      out.value[moves[i]] = 2 - exact.after(board, moves[i], -1, 1);
    out.solved = !exact.aborted;
    out.nodes = exact.nodes;
    return true;
  }
  if (request.crossK) {
    request.open[0] = board.open[0];
    request.open[1] = board.open[1];
    request.work = request.cap;
    int moves[9];
    reply.count = board.legal(moves);
    reply.nodes = reply.timedOut = 0;
    for (int i = 0; i < reply.count; ++i) reply.children[i][0] = moves[i];
    review::Solver solver;
    solver.solve();
    out.nodes = reply.nodes;
    for (int i = 0; i < reply.count; ++i) {
      const auto &c = reply.children[i];
      if (c[1] != c[2]) return true;
      out.value[c[0]] = 2 - c[1];
    }
    out.solved = 1;
    return true;
  }
  points::Board root;
  root.init();
  if (root.score != board.diff || root.open != board.open[board.side]) return false;
  reply.timedOut = 0;
  if (!engine.reset(18, false)) return false;
  // 只求胜和负。搜完全部剩余格，不做减层。超出节点预算整帧作废。
  for (int bits = table[root.code[root.next]].empty; bits; bits &= bits - 1) {
    const int c = first(bits);
    const int v = engine.probe(root, root.next * 9 + c, 81-root.ply, -1, 1, false);
    if (reply.timedOut) break;
    out.value[root.next * 9 + c] = v > 0 ? 1 : v == 0 ? 2 : 3;
  }
  out.solved = !reply.timedOut;
  out.nodes = engine.nodes;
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
  if ((request.cap = std::atoi(argv[1])) <= 0) return 1;
  prepareSmall(true);
  prepareBounds(true);
  continuation = 1;
  points::Engine engine{};
  Task task;
  while (std::fread(&task, 1, sizeof(task), stdin) == sizeof(task)) {
    Solved out{};
    if (!solve(engine, task, out)) return 2;
    if (std::fwrite(&out, sizeof(out), 1, stdout) != 1) return 3;
  }
  return std::ferror(stdin) ? 4 : 0;
}
