struct Local {
  int marks[2], threats[2];

  void load(int b) {
    marks[0] = marks[1] = 0;
    for (int c = 0; c < grid.n; ++c) {
      const int v = request.marks[b * grid.n + c];
      if (v) marks[v - 1] |= 1 << c;
    }
    if (indexed && grid.n > 16) for (int p = 0; p < 2; ++p) threats[p] = grid.winning(marks[p]);
  }

  int empty() const { return grid.full ^ (marks[0] | marks[1]); }
  int wins(int p) const {
    return (grid.n <= 16 ? grid.completions(marks[p]) : threats[p]) & empty();
  }
  [[gnu::always_inline]] int put(int p, int c) {
    const int bit = 1 << c, before = marks[p];
    const int mark = marks[p] = before | bit;
    if constexpr (!indexed) return grid.made(mark, c);
    if (grid.n <= 16) return grid.scores[mark] - grid.scores[before];
    const bool formed = threats[p] & bit;
    if (grid.k == 2) threats[p] |= grid.neighbors[c];
    else threats[p] = grid.winning(mark);
    return formed && (grid.combined || (grid.scoring && !request.crossK)) ? grid.made(mark, c) : formed;
  }
};

// 宫内位图只改落子的一宫。MCTS 复制根局面，Minimax 逐层保存以下摘要并撤回该宫。
static int crossPoints(const Local *, int);

struct Turn {
  int side, next, ply, own[2], last, open[2], diff;
  int local[2], spanning[2];
  int anyOpen() const { return open[0] | open[1]; }
  int legal() const { return next == grid.n ? open[side] : (1 << next) & open[side]; }

  void load(Local *boards = nullptr) {
    side = request.side;
    next = request.next;
    ply = request.ply;
    last = request.last;
    open[0] = request.open[0];
    open[1] = request.open[1];
    own[0] = own[1] = 0;
    if (request.owner != NoOwner) for (int b = 0; b < grid.n; ++b) {
      if (request.owners[b]) own[request.owners[b] - 1] |= 1 << b;
    }
    for (int p = 0; p < 2; ++p) {
      local[p] = request.local[p];
      spanning[p] = request.spanning[p];
    }
    diff = grid.scoring ? request.scores[0] - request.scores[1] : pop(own[0]) - pop(own[1]);
    if (boards) for (int b = 0; b < grid.n; ++b) boards[b].load(b);
  }

  static int scoringResult(int diff, int side) {
    if (diff) return diff > 0 ? 1 : 2;
    if (request.ranking == ByMoves && side) return 2;
    return request.fallback;
  }

  int score(int p) const {
    return local[p] * request.localWeight + spanning[p] * request.crossWeight +
      pop(own[p]) * request.boardWeight + (request.macroWeight ? grid.macroLines(own[p]) * request.macroWeight : 0);
  }

  int comparison(int metric) const {
    switch (metric) {
      case Score: return score(0) - score(1);
      case Territory: return pop(own[0]) - pop(own[1]);
      case Lines: return local[0] - local[1];
      case Spanning: return spanning[0] - spanning[1];
      case Macro: return grid.macroLines(own[0]) - grid.macroLines(own[1]);
      case Fewer: return -side;
      case Earlier: return last < 0 ? 0 : last ? 1 : -1;
    }
    return 0;
  }

  int settle(int *decision = nullptr) const {
    if (!decision && !grid.combined) {
      if (grid.scoring) return scoringResult(diff, side);
      if (request.ranking && diff) return diff > 0 ? 1 : 2;
      if (request.ranking == Race && last >= 0) return 2 - last;
      return 3;
    }
    for (int order = request.ranking; order; order >>= 4) {
      const int metric = order & 15, delta = comparison(metric);
      if (delta) {
        if (decision) *decision = metric;
        return delta > 0 ? 1 : 2;
      }
    }
    return request.fallback;
  }

  template<Kernel Mode = General>
  [[gnu::always_inline]] int put(Local *boards, int b, int c) {
    Local &here = boards[b];
    const int made = here.put(side, c);
    // 仅在终局比较跨宫线时，可用行位图一次计数，省去模拟中逐手扫描。
    const bool late = Mode == General && grid.combined && request.crossK == grid.k && !request.goalCross &&
      !(request.goalScore && request.crossWeight);
    const int spans = Mode == General && !late && grid.combined && request.crossK ? spanningGain<false>(boards, b * grid.n + c) : 0;
    const int result = advance<Mode>(here, b, c, made, spans);
    if (result >= 0) return result;
    if (late) for (int p = 0; p < 2; ++p) spanning[p] = crossPoints(boards, p) - local[p];
    if ((Mode == Scoring || grid.scoring) && request.crossK) diff = crossPoints(boards, 0) - crossPoints(boards, 1);
    return Mode == Scoring ? scoringResult(diff, side) : settle();
  }

  bool take(int p, int b) {
    own[p] |= 1 << b;
    diff += p ? -1 : 1;
    if (request.owner == First && (grid.combined || request.ranking == Race)) last = p;
    if (grid.combined) return false;
    return request.target ? pop(own[p]) >= request.target : grid.made(own[p], b) != 0;
  }

  bool claim(const Local &l, int b) {
    const int bit = 1 << b, q = side ^ 1;
    if (request.owner == First) return !((own[0] | own[1]) & bit) && take(side, b);
    int after = side;
    if (request.owner == Lead || request.owner == Cancel) {
      const int theirs = grid.points(l.marks[q]);
      if (theirs) {
        const int mine = request.owner == Lead ? grid.points(l.marks[side]) : theirs;
        after = mine == theirs ? -1 : mine > theirs ? side : q;
      }
    }
    const int before = (own[0] & bit) ? 0 : (own[1] & bit) ? 1 : -1;
    if (before == after) return false;
    if (before >= 0) {
      own[before] &= ~bit;
      diff -= before ? -1 : 1;
    }
    return after >= 0 && take(after, b);
  }

  // 位 0 和位 1 表示本宫分别禁止先手和后手。双方规则相同时只算一次。
  static int bans(bool x, bool o) { return x | (o << 1); }

  [[gnu::always_inline]] int restriction(int rule, const Local &l, int bit, int made) const {
    switch (rule) {
      case Never: return 0;
      case Line: return made ? 3 : bans(!(open[0] & bit), !(open[1] & bit));
      case AnyStuck: return grid.stuck(l.marks[0], l.marks[1]) ? 3 : 0;
      case BothStuck: return grid.stuck(l.marks[0], l.marks[1]) == 3 ? 3 : 0;
      case OwnStuck: return grid.stuck(l.marks[0], l.marks[1]);
      case OwnLine: return bans(grid.points(l.marks[0]), grid.points(l.marks[1]));
      case OtherLine: return bans(grid.points(l.marks[1]), grid.points(l.marks[0]));
      case BothLines: return grid.points(l.marks[0]) && grid.points(l.marks[1]) ? 3 : 0;
      case Owned: return bans(own[0] & bit, own[1] & bit);
      case RivalOwned: return bans(own[1] & bit, own[0] & bit);
    }
    return 0;
  }

  int restricted(const Local &l, int bit, int made) const {
    if (!l.empty()) return 3;
    const int a = request.ban[0], b = request.ban[1];
    if (a == b) return restriction(a, l, bit, made);
    return (restriction(a, l, bit, made) & 1) | (restriction(b, l, bit, made) & 2);
  }

  template<bool Complete>
  int spanningGain(const Local *boards, int m) const {
    const auto &row = grid.across[m];
    int total = 0;
    for (int i = 0; i < row.size; ++i) {
      const int index = row.lines[i];
      if (!grid.spans[index]) continue;
      const int *line = grid.slots + index * grid.crossK;
      int j = 0;
      for (; j < grid.crossK; ++j) {
        const int at = line[j];
        if constexpr (Complete) {
          if (request.marks[at] != side + 1) break;
        } else if (!(boards[at / grid.n].marks[side] & (1 << (at % grid.n)))) break;
      }
      total += j == grid.crossK;
    }
    return total;
  }

  int victory() const {
    if (request.macroWin && grid.macroLines(own[side])) return Macro;
    if (request.target && pop(own[side]) >= request.target) return Territory;
    if (request.goalScore && score(side) >= request.goalScore) return Score;
    if (request.goalLocal && local[side] >= request.goalLocal) return Lines;
    if (request.goalCross && spanning[side] >= request.goalCross) return Spanning;
    return None;
  }

  // 同一手先更新归属和计数，再按下一方的权限路由。即时胜利优先于所有终局比较。
  template<Kernel Mode = General, bool Complete = false, bool CloseLine = false>
  [[gnu::always_inline]] int advance(const Local &l, int b, int c, int made, int spans = 0, int *decision = nullptr) {
    int won = 0;
    if constexpr (Mode == LeadRollout) {
      if (made && claim(l, b)) return side + 1;
    } else if constexpr (Mode == Standard) {
      if (made && take(side, b)) return side + 1;
    } else if constexpr (Mode == Scoring) {
      ++ply;
      if (!request.crossK) diff += side ? -made : made;
    } else {
      ++ply;
      if (made) {
        if (request.owner != NoOwner) {
          if (claim(l, b) && !Complete) return side + 1;
        } else if (!request.crossK) diff += side ? -made : made;
      }
      if (Complete || grid.combined) {
        local[side] += made;
        spanning[side] += spans;
        if (made || spans) {
          const int goal = victory();
          if (goal) {
            if constexpr (!Complete) return side + 1;
            *decision = goal;
            won = side + 1;
          }
        }
      }
    }
    const int bit = 1 << b;
    if constexpr (Mode == Scoring || Mode == LeadRollout || CloseLine) {
      if (!l.empty() || (CloseLine && made)) open[0] = open[1] = open[0] ^ bit;
    } else {
      const int mask = restricted(l, bit, made);
      open[0] = (open[0] | bit) & ~((mask & 1) << b);
      open[1] = (open[1] | bit) & ~((mask >> 1) << b);
    }
    side ^= 1;
    next = request.routes[c];
    const bool forced = open[side] & (1 << next);
    if (!forced && !request.end) next = grid.n;
    if constexpr (Complete) if (won) return won;
    if constexpr (Mode == General) if (grid.combined) {
      if (request.limit && ply >= request.limit) return -MoveLimit;
      if (request.allOwned && (own[0] | own[1]) == grid.full) return -AllOwned;
    }
    if (forced) return 0;
    return request.end ? -Unavailable : open[side] ? 0 : -Exhausted;
  }
};

static int crossPoints(const Local *boards, int player) {
  if (grid.small()) {
    // 每行 9 格留一位隔断。按起点分成前四行与后五行，各用一个 64 位整数计数。
    auto band = [&](int base) {
      auto spread = [&](int b) { return grid.spread[boards[b].marks[player]]; };
      return spread(base) | (spread(base + 1) << 3) | (spread(base + 2) << 6);
    };
    auto count = [](u64 rows, u64 starts) {
      auto runs = [&](int d) { return __builtin_popcountll(starts & (rows >> d) & (rows >> (2*d))); };
      return runs(1) + runs(9) + runs(10) + runs(11);
    };
    const u64 top = band(0), mid = band(3), bottom = band(6);
    const u64 upper = top | (mid << 30), lower = (mid >> 10) | (bottom << 20);
    return count(upper, upper & ((1ull << 40) - 1)) + count(lower, lower);
  }
  int rows[BOARDS];
  const int width = grid.cols, height = grid.rows, k = grid.k, mask = (1 << width) - 1;
  for (int b = 0; b < grid.n; b += width) for (int y = 0; y < height; ++y) {
    int row = 0;
    for (int x = width - 1; x >= 0; --x)
      row = (row << width) | ((boards[b + x].marks[player] >> (y * width)) & mask);
    rows[b / width * height + y] = row;
  }
  int score = 0;
  for (int y = 0; y < height * height; ++y) {
    const int row = rows[y];
    int horizontal = row;
    for (int i = 1; i < k; ++i) horizontal &= row >> i;
    score += pop(horizontal);
    if (y + k > height * height) continue;
    int a = row, b = row, c = row;
    for (int i = 1; i < k; ++i) {
      const int next = rows[y + i];
      a &= next; b &= next << i; c &= next >> i;
    }
    score += pop(a) + pop(b) + pop(c);
  }
  return score;
}
