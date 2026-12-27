namespace review {
// 区间是当前执子方能确保的结果。搜索未完成时只保留已证明的上下界。
struct Bounds {
  int low = -1, high = 1;
  bool known() const { return low == high; }
  Bounds flip() const { return {-high, -low}; }
};

struct Solver {
  general::State state{};
  int limit;
  int killer[81][9]{};
  bool standard, local;

  // 小盘的置换表逐宫核对双方占位、归属、禁落和指引，哈希只用于定位。
  struct Record {
    u32 flags, cells[9];
    Bounds value;
    int steps;
  };
  Record *memo = nullptr;
  u32 mask;
  Record *lookup(Record &key) const {
    key.flags = 1 + state.next + 16 * state.side + (standard ? 0 : 32 * (state.last + 1));
    u32 hash = key.flags;
    for (int b = 0; b < grid.n; ++b) {
      const auto &l = state.boards[b];
      const u32 marks = standard && !(state.open[0] & (1 << b)) ? 0 : l.marks[0] | (l.marks[1] << 9);
      key.cells[b] = marks |
        (((state.own[0] >> b) & 1) << 18) | (((state.own[1] >> b) & 1) << 19) |
        (((state.open[0] >> b) & 1) << 20) | (((state.open[1] >> b) & 1) << 21);
      hash = (hash ^ key.cells[b]) * 16777619u;
    }
    return &memo[(hash ^ (hash >> 16)) & mask];
  }
  static bool equal(const Record &a, const Record &b) {
    if (a.flags != b.flags) return false;
    for (int i = 0; i < grid.n; ++i) if (a.cells[i] != b.cells[i]) return false;
    return true;
  }

  template<class Evaluate>
  auto play(int b, int c, Evaluate evaluate) {
    ++reply.nodes;
    const Turn before = state;
    const Local here = state.boards[b];
    const int result = state.put(b, c);
    const auto value = evaluate(result, before.side);
    static_cast<Turn &>(state) = before;
    state.boards[b] = here;
    return value;
  }

  static int outcome(int result, int side) {
    return result == 3 ? 0 : result == side + 1 ? 1 : -1;
  }

  Bounds after(int b, int c, int d, int alpha, int beta) {
    return play(b, c, [&](int result, int side) -> Bounds {
      if (!result) return d > 1 ? search(d - 1, -beta, -alpha).flip() : Bounds{};
      const int v = outcome(result, side);
      return {v, v};
    });
  }

  bool out() const { return reply.nodes >= u32(limit) || expired(); }

  int priority(int b, int empty) const {
    if (!(empty & (empty - 1))) return empty;
    const Local &l = state.boards[b];
    const int p = state.side;
    if (standard) {
      const int last = killer[state.ply][b] & empty;
      if (last) return last;
      if (l.wins(p)) return l.wins(p);
    }
    if (!local) return l.wins(p) | l.wins(p ^ 1);
    // 宫内计分优先看能得分、能挡线、对手应手少的走法。排序不参与证明。
    int preferred = 0, high = -1000;
    for (int bits = empty; bits; bits &= bits - 1) {
      const int c = first(bits), bit = 1 << c;
      const auto &to = state.boards[c];
      const int allowed = b == c ? ~bit : -1;
      const int rank = 6 * grid.points(l.marks[p] | bit) + 3 * grid.points(l.marks[p ^ 1] | bit)
        - 4 * !!(to.wins(p ^ 1) & allowed) - 6 * pop(to.empty() & allowed);
      if (rank > high) { high = rank; preferred = bit; }
    }
    return preferred;
  }

  bool winsNow() const {
    for (int targets = state.legal() & grid.macroWinning(state.own[state.side]); targets; targets &= targets - 1)
      if (state.boards[first(targets)].wins(state.side)) return true;
    return false;
  }

  Bounds search(int depth, int alpha, int beta) {
    if (out()) return {};
    const int p = state.side;
    if (standard) {
      // 剔除填满所有空格也无法成线的宫。
      int mine = state.own[p], theirs = state.own[p ^ 1];
      for (int open = state.open[p]; open; open &= open - 1) {
        const int b = first(open);
        const auto &l = state.boards[b];
        if (grid.points(grid.full ^ l.marks[p ^ 1])) mine |= 1 << b;
        if (grid.points(grid.full ^ l.marks[p])) theirs |= 1 << b;
      }
      const bool can = grid.macroLines(mine);
      const bool rival = grid.macroLines(theirs);
      if (!can && !rival) return {0, 0};
      if (!can && alpha >= 0) return {-1, 0};
      if (!rival && beta <= 0) return {0, 1};
      if (winsNow()) return {1, 1};
    }
    Bounds best{-1, -1};
    int finish = 0;
    if (local) {
      // 满宫会立即结算，先处理这些落点，余下应手再递归。
      const auto &board = state.boards[state.next];
      const int empty = board.empty();
      finish = empty & ~state.open[p];
      if (empty == (1 << state.next)) finish = empty;
      for (int ends = finish; ends; ends &= ends - 1) {
        const int mark = board.marks[p];
        const int gain = grid.points(mark | (ends & -ends)) - grid.points(mark);
        const int result = Turn::scoringResult(state.diff + (p ? -gain : gain), p ^ 1);
        if (result == p + 1) return {1, 1};
        if (result == 3) best = {0, 0};
      }
      if (finish == empty) return best;
      if (best.low >= beta) return {best.low, 1};
      // 宫内计分的得分只增不减。把全部空格让给落后方仍追不上时，胜负已定。
      const int diff = state.diff;
      if (diff) {
        const int behind = diff > 0;
        int lead = abs(diff);
        for (int open = state.open[p]; open && lead > 0; open &= open - 1) {
          const auto &l = state.boards[first(open)];
          lead -= grid.points(grid.full ^ l.marks[behind ^ 1]) - grid.points(l.marks[behind]);
        }
        if (lead > 0) return behind == p ? Bounds{-1,-1} : Bounds{1,1};
      }
    }
    Record key{};
    Record *hit = memo && depth > 2 ? lookup(key) : nullptr;
    if (hit && equal(*hit, key)) {
      key.value = hit->value;
      if (key.value.known() || key.value.low >= beta || key.value.high <= alpha) return key.value;
      alpha = max(alpha, key.value.low);
      beta = min(beta, key.value.high);
    }
    auto save = [&](Bounds v) {
      if (!hit || (v.low == -1 && v.high == 1)) return v;
      key.value = {max(key.value.low, v.low), min(key.value.high, v.high)};
      *hit = key;
      return key.value;
    };
    const int legal = state.legal();
    int focus = 0;
    if (standard && (legal & (legal - 1))) {
      for (int bits = legal; bits; bits &= bits - 1)
        if (state.boards[first(bits)].wins(p)) focus |= bits & -bits;
    }
    for (int bits = legal; bits;) {
      const int b = first((focus & bits) ? focus & bits : bits);
      bits ^= 1 << b;
      int empty = state.boards[b].empty() & ~finish;
      const int preferred = priority(b, empty);
      while (empty) {
        if (out()) return {best.low, 1};
        const int c = first((preferred & empty) ? preferred & empty : empty);
        empty ^= 1 << c;
        const Bounds v = after(b, c, depth, max(alpha, best.low), beta);
        best.low = max(best.low, v.low);
        best.high = max(best.high, v.high);
        if (best.low >= beta) {
          if (standard) killer[state.ply][b] = 1 << c;
          return save({best.low, 1});
        }
      }
    }
    return save(best);
  }

  // 只用剩余预算求步数。胜方求快、负方拖延；保和路线长短不同则不报步数。
  int distance(int target, int cap) {
    if (cap <= 0 || out()) return 0;
    // 标准规则只能在自己的回合获胜，已排除一步胜时至少需再走三步。
    if (standard && target) {
      if (target > 0 && winsNow()) return 1;
      if (cap < (target > 0 ? 3 : 2)) return 0;
    }
    Record key{};
    Record *hit = memo ? lookup(key) : nullptr;
    if (hit && equal(*hit, key)) {
      if (target < hit->value.low || target > hit->value.high) return 0;
      if (hit->steps) return hit->steps <= cap ? hit->steps : 0;
    }
    int best = 0;
    for (int boards = state.legal(); boards; boards &= boards - 1) {
      const int b = first(boards);
      int empty = state.boards[b].empty();
      const int preferred = priority(b, empty);
      while (empty) {
        if (out()) return 0;
        const int c = first((preferred & empty) ? preferred & empty : empty);
        empty ^= 1 << c;
        const int n = play(b, c, [&](int result, int side) {
          if (result) return outcome(result, side) == target ? 1 : -1;
          if (!target) {
            // 当前已证和。排除送给对手必胜的走法，未证实能保和的不能略过。
            const auto v = search(grid.n * grid.n - state.ply, 0, 1);
            if (v.low > 0) return -1;
            if (v.high > 0) return 0;
          }
          const int d = distance(-target, cap - 1);
          return d ? d + 1 : 0;
        });
        if (target > 0) {
          if (n <= 0) continue;
          if (n <= (standard ? 3 : 1)) return n;
          best = n;
          cap = n - 1;
        } else {
          if (!target && n < 0) continue;
          if (n <= 0 || (!target && best && n != best)) return 0;
          best = max(best, n);
        }
      }
    }
    if (out()) return 0;
    if (hit && best) {
      key.value = {target, target};
      key.steps = best;
      *hit = key;
    }
    return best;
  }

  void measure(int cap, bool draws = false) {
    for (int i = 0; i < reply.count; ++i) {
      auto &c = reply.children[i];
      if (c[1] != c[2] || c[3] || (c[1] == 0) != draws) continue;
      if (out()) return;
      c[3] = play(c[0] / grid.n, c[0] % grid.n, [&](int, int) {
        const int n = distance(-c[1], cap - 1);
        return n ? n + 1 : 0;
      });
    }
  }

  void solve(bool steps = false) {
    state.init();
    limit = request.work;
    standard = kernelFor() == Standard;
    local = kernelFor() == Scoring;
    if (grid.n <= 9 && limit >= 4096) {
      const int size = limit < 200000 ? 4096 : 32768;
      if (reserve((size * sizeof(Record) + SLOT - 1) / SLOT)) {
        memo = reinterpret_cast<Record *>(storage);
        memset(memo, 0, size * sizeof(Record));
        mask = size - 1;
      }
    }
    const int left = (request.limit ? request.limit : grid.n * grid.n) - state.ply;
    for (int i = 0; i < reply.count; ++i) {
      reply.children[i][1] = -1;
      reply.children[i][2] = 1;
    }
    // 所有候选先查短变化，避免一个难解分支独占整步的时间。
    for (int d = 1;; d = d < 3 ? d + 1 : left) {
      bool complete = true;
      for (int i = 0; i < reply.count; ++i) {
        auto &c = reply.children[i];
        if (c[1] == c[2]) continue;
        if (out()) return;
        const Bounds v = after(c[0] / grid.n, c[0] % grid.n, d, -1, 1);
        c[1] = max(c[1], v.low);
        c[2] = min(c[2], v.high);
        if (c[1] != c[2]) complete = false;
        else if (d == 1) c[3] = 1;
      }
      reply.visits = d;
      if (complete || d == left) break;
      if (steps && d == 3 && limit >= 4096) measure(3);
    }
    if (!steps || left < 2) return;
    for (int d = 4; d < left; d *= 2) measure(d);
    measure(left);
    measure(left, true);
  }
};

static int run() {
  if (!request.valid()) return -1;
  grid.configure();
  rootMoves.prepare(false);
  if (!rootMoves.count) return -1;
  continuation = 0;
  interval = 256;
  countdown = 1;
  memset(&reply, 0, __builtin_offsetof(Reply, children));
  reply.count = rootMoves.count;
  for (int i = 0; i < reply.count; ++i) {
    auto &c = reply.children[i];
    c[0] = rootMoves.items[i];
    c[1] = c[2] = c[3] = 0;
  }
  Solver solver;
  solver.solve(true);
  return 1;
}
}
