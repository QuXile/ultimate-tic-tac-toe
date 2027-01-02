namespace review {
enum Goal { OutcomeOnly, Distances, AllDraws };

// 区间是当前执子方能确保的结果。搜索未完成时只保留已证明的上下界。
struct Bounds {
  int8_t low, high;
  Span steps;
  constexpr Bounds(int a = -1, int b = 1, Span d = {}) : low(a), high(b), steps(d) {}
  bool known() const { return low == high; }
  Bounds flip() const { return {-high, -low, known() && low ? steps.next() : Span{}}; }
};

// 在预算用完时只保存尚未完成的递归路径。下批重放这条路径，已查完的兄弟无需再走。
enum Phase : uint8_t { Verdict, Tempo, Draw };
struct Frame {
  Phase phase;
  int boards, cells, preferred = 0;
  Bounds best{}, prior{};
  Span longest{};
  bool seen = false;
  int16_t cap = 0, distance = 0;
};
struct Trail {
  int size, bound;
  uint8_t data[MOVES * (sizeof(Frame) + sizeof(u32) * WORDS)];
  bool waiting(Phase phase) const { return size && data[size - sizeof(Frame)] == phase; }
  // 只有保和枚举需要带上步数集合，紧跟在对应层的下方。
  void push(const Frame &frame, const u32 *draws = nullptr, int bytes = 0) {
    if (bytes) {
      __builtin_memcpy(data + size, draws, bytes);
      size += bytes;
    }
    __builtin_memcpy(data + size, &frame, sizeof(frame));
    size += sizeof(frame);
  }
  void pop(Frame &frame, u32 *draws, int bytes) {
    size -= sizeof(frame);
    __builtin_memcpy(&frame, data + size, sizeof(frame));
    if (bytes) {
      size -= bytes;
      __builtin_memcpy(draws, data + size, bytes);
    }
  }
};
static Trail trail{};
static int tableSize;
static uint16_t generation;

// 规则头和指引必须完全一致。按实例保存，避免跨规则沿用证明或在每轮拼接字符串。
static bool sameRules(bool reuse) {
  static bool warm;
  constexpr int count = __builtin_offsetof(Request, ply) / sizeof(int);
  static int rules[count + BOARDS];
  bool same = reuse && warm;
  warm = reuse;
  if (!reuse) return false;
  int next[count + BOARDS];
  __builtin_memcpy(next, &request, count * sizeof(int));
  __builtin_memcpy(next + count, request.routes, grid.n * sizeof(int));
  for (int i = 0; i < count + grid.n; ++i) {
    if (rules[i] != next[i]) same = false;
    rules[i] = next[i];
  }
  return same;
}

template<bool Wide = false>
struct Solver {
  general::State state{};
  int limit;
  bool extending = false, paused = false;

  bool restore(Frame &frame, Phase phase, u32 *draws = nullptr, int bytes = 0) const {
    if (!extending || !trail.waiting(phase)) return false;
    trail.pop(frame, draws, bytes);
    return true;
  }
  int killer[Wide ? 1 : 81][9]{};
  bool standard, local, cross, allDraws, direct, countLocal;
  int possible[2]{};
  int secure[2]{};

  void territory(int player, int b, int mark) {
    const int lead = floorScore(mark);
    if (lead >= 0) possible[player ^ 1] &= ~(1 << b);
    if (lead > 0) secure[player] |= 1 << b;
  }

  static int points(int mark) { return Wide ? grid.points(mark) : grid.scores[mark]; }
  static int floorScore(int mark) {
    return points(mark) - points(grid.full ^ mark);
  }

  // 置换表逐项核对双方占位、归属、禁落和指引，哈希只用于定位。
  // 入表时小盘至多剩 81 手，大盘至多 32 手。用超出范围的值标记保和步数全集。
  static constexpr uint8_t CompleteDraw = 255;
  static constexpr uint8_t ExcludedDraw = 254;
  struct Proof {
    Bounds value;
    uint8_t excluded[2]{}; // 分别排除了对手、本方在多少步内强制获胜
  };
  struct Key {
    u64 a, b;
    u32 flags;
    uint16_t last, stamp;
    bool operator==(const Key &other) const {
      return stamp == other.stamp && flags == other.flags && last == other.last && a == other.a && b == other.b;
    }
  };
  struct Record {
    Key key;
    Proof proof;
  };
  static_assert(sizeof(Record) == 32);
  using Lengths = u32[Wide ? 1 : 3];
  Lengths *lengthsTable = nullptr;
  Record *memo = nullptr;
  u32 mask;
  uint16_t cells[9]{};
  uint8_t offsets[Wide ? MOVES : 1];
  u64 squares[Wide ? BOARDS : 1];
  u64 added = 0;
  // 每个可用空格两位。大盘记录的是相对根局面的新增落子，只有起始占位和空格编号都相同时才能续用。
  bool indexRemaining(bool reuse) {
    static int root[BOARDS][2];
    static int open;
    if (open != state.anyOpen()) reuse = false;
    open = state.anyOpen();
    for (int b = 0; b < grid.n; ++b) for (int p = 0; p < 2; ++p) {
      const int marks = state.boards[b].marks[p];
      if (root[b][p] != marks) reuse = false;
      root[b][p] = marks;
    }
    int shift = 0;
    for (int bits = open; bits; bits &= bits - 1) {
      const int b = first(bits);
      squares[b] = 0;
      for (int m = state.boards[b].empty(); m; m &= m - 1) {
        squares[b] |= 3ull << shift;
        offsets[b * grid.n + first(m)] = shift;
        shift += 2;
      }
    }
    return reuse;
  }

  void update(int b) {
    const int owner = ((state.own[0] >> b) & 1) + 2 * ((state.own[1] >> b) & 1);
    cells[b] = standard && !(state.open[0] & (1 << b)) ? 0 : code9(state.boards[b]) + owner * 19683;
  }
  Record *lookup(Key &key) const {
    key.stamp = generation;
    if constexpr (Wide) {
      // 两方归属各 25 位，最近取得归属的一方占 2 位。后手权限的高 9 位与它们同存。
      key.a = added;
      key.b = state.own[0] | (u64(state.own[1]) << 25) | (u64(state.last + 1) << 50) |
        (u64(state.open[1] >> 16) << 52);
      key.flags = (state.open[0] << 6) | (state.side << 5) | state.next;
      key.last = state.open[1];
    } else {
      __builtin_memcpy(&key.a, cells, 8);
      __builtin_memcpy(&key.b, cells + 4, 8);
      key.last = cells[8];
      key.flags = 1 + state.next + 16 * state.side + (standard ? 0 : 32 * (state.last + 1));
      if (standard) key.flags |= (state.open[0] << 5) | (state.own[0] << 14) | (u32(state.own[1]) << 23);
      else key.flags |= (state.open[0] << 7) | (state.open[1] << 16);
    }
    const u64 tag = (u64(key.flags) << 16) | key.last;
    const u64 hash = key.a * 0x9e3779b97f4a7c15ULL + key.b * 0xbf58476d1ce4e5b9ULL + tag * 0x94d049bb133111ebULL;
    return &memo[(hash >> 49) & mask];
  }
  static void store(Record &a, const Key &key, Proof proof) {
    a.key = key;
    a.proof = proof;
  }

  template<class Evaluate>
  auto play(int b, int c, const Evaluate &evaluate) {
    ++reply.nodes;
    const Turn before = state;
    const Local here = state.boards[b];
    const int x = possible[0], o = possible[1];
    const int locked = secure[before.side];
    int result;
    if (standard) {
      ++state.ply;
      auto &local = state.boards[b];
      result = state.advance<Standard, false, true>(local, b, c, local.put(state.side, c));
      if (result < 0) result = 3;
      if (!result) {
        const int bit = 1 << b;
        if (!(state.open[0] & bit)) {
          possible[before.side] &= ~bit | state.own[before.side];
          possible[state.side] &= ~bit;
        } else if (!points(grid.full ^ local.marks[before.side])) {
          possible[state.side] &= ~bit;
        }
      }
    } else if (grid.lead) {
      ++state.ply;
      result = state.Turn::put<LeadRollout>(state.boards, b, c);
      if (!result) territory(before.side, b, state.boards[b].marks[before.side]);
    } else if (countLocal || cross) result = state.Turn::put<Scoring>(state.boards, b, c);
    else result = state.put(b, c);
    if (countLocal && !result) {
      const int mark = here.marks[before.side];
      possible[before.side] += floorScore(mark | (1 << c)) - floorScore(mark);
    }
    const auto previous = memo && !Wide ? cells[b] : 0;
    const u64 saved = added;
    if (memo && !result) {
      if constexpr (Wide) {
        if (standard && !(state.open[0] & (1 << b))) added &= ~squares[b];
        else added |= 1ull << (offsets[b * grid.n + c] + before.side);
      } else update(b);
    }
    const auto value = evaluate(result, before.side);
    if (memo && !Wide) cells[b] = previous;
    added = saved;
    if (standard || countLocal || grid.lead) { possible[0] = x; possible[1] = o; }
    if (grid.lead) secure[before.side] = locked;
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
      return {v, v, 1};
    });
  }

  bool out() const { return reply.nodes >= u32(limit) || expired(); }

  // 每次只挑下一组优先走法。未能截断时再给余下的格排序，续算保留被中断的组。
  int priority(int b, int empty) const {
    if (!(empty & (empty - 1))) return empty;
    const Local &l = state.boards[b];
    const int p = state.side;
    if (direct || standard) {
      const int last = !Wide ? killer[state.ply][b] & empty : 0;
      if (direct) {
        const int to = state.open[p ^ 1] & empty;
        if (to) {
          if (!(to & (to - 1))) return to;
          const int take = grid.lead ? leadMoves(l, p) : l.wins(p);
          if (standard && (take & to)) return take & to;
          // 优先送往应手少的宫。若指回本宫，扣掉本手。应手一样多时优先夺宫，再用同层截断着。
          int best = 0, least = 4 * BOARDS + 1;
          for (int set = to; set; set &= set - 1) {
            const int c = first(set), bit = set & -set;
            const int replies = pop(state.boards[c].empty()) - (b == c);
            const int cost = 4 * replies - 2 * !!(take & bit) - !!(last & bit);
            if (cost < least) { least = cost; best = bit; }
          }
          return best;
        }
      }
      if (last) return last;
      if (const int take = l.wins(p) & empty) return take;
    }
    if (!local && !cross) {
      const int threat = (l.wins(p) | l.wins(p ^ 1)) & empty;
      return threat ? threat : empty;
    }
    // 宫内计分按新增线数排序。宫间连线不只看单宫，优先把对手送到应手少的宫。
    int preferred = 0, high = -1000;
    const int gain = l.wins(p), block = l.wins(p ^ 1);
    for (int bits = empty; bits; bits &= bits - 1) {
      const int c = first(bits), bit = 1 << c;
      const auto &to = state.boards[c];
      const int allowed = b == c ? ~bit : -1;
      const int danger = !!(to.wins(p ^ 1) & allowed);
      const int bonus = cross ? 3 * !!(gain & bit) + !!(block & bit) - danger
        : 6 * points(l.marks[p] | bit) + 3 * points(l.marks[p ^ 1] | bit) - 4 * danger;
      const int rank = bonus - 6 * pop(to.empty() & allowed);
      if (rank > high) { high = rank; preferred = bit; }
    }
    return preferred;
  }

  [[gnu::always_inline]] bool winsNow() const {
    const int own = state.own[state.side];
    for (int targets = state.legal() & (Wide ? grid.winning(own) : grid.completions(own)); targets; targets &= targets - 1) {
      const auto &l = state.boards[first(targets)];
      if (standard ? l.wins(state.side) : leadMoves(l, state.side)) return true;
    }
    return false;
  }

  // 指向满宫时立即结算。一次处理全部结束着，只对余下落点递归。
  int finishing(int empty) const {
    return empty == (1 << state.next) ? empty : empty & ~state.open[state.side];
  }

  int finishScore(int finish) {
    int p = state.side, best = -1;
    auto &board = state.boards[state.next];
    const int other = cross ? crossPoints(state.boards, p ^ 1) : 0;
    for (int ends = finish; ends; ends &= ends - 1) {
      const int mark = board.marks[p];
      const int bit = ends & -ends;
      int diff;
      if (cross) {
        board.marks[p] = mark | bit;
        const int lead = crossPoints(state.boards, p) - other;
        board.marks[p] = mark;
        diff = p ? -lead : lead;
      } else {
        const int gain = points(mark | bit) - points(mark);
        diff = state.diff + (p ? -gain : gain);
      }
      const int result = Turn::scoringResult(diff, p ^ 1);
      if (result == p + 1) return 1;
      if (result == 3) best = 0;
    }
    return best;
  }

  // 同宫成线后指向已封宫（包括本宫），所得归属、可选宫和剩余步数都相同。只在内层合并。
  int distinct(int b, int empty) const {
    if (standard && direct) {
      int free = empty & ((1 << b) | ~state.open[0]);
      if (free & (free - 1)) {
        free &= state.boards[b].wins(state.side);
        empty &= ~(free & (free - 1));
      }
    }
    return empty;
  }

  // 可自由选宫时，优先保留对下一手的指引。同号指引下先查能顺便成线的宫。
  int favor(int legal) const {
    int focus = 0, p = state.side;
    if ((direct || standard) && (legal & (legal - 1))) {
      int take = 0;
      for (int bits = legal; bits; bits &= bits - 1) {
        const auto &l = state.boards[first(bits)];
        if (l.wins(p) & state.open[p ^ 1]) focus |= bits & -bits;
        if (l.empty() & state.open[p ^ 1]) take |= bits & -bits;
      }
      if (!focus) focus = take;
    }
    return focus;
  }

  Bounds search(int depth, int alpha, int beta, bool *dead = nullptr) {
    if (reply.nodes >= u32(limit) || reply.timedOut) {
      paused = extending;
      return {};
    }
    const int p = state.side;
    int low = -1, high = 1;
    if ((standard || grid.lead) && winsNow()) return {1, 1, 1};
    // 给对手所有空格后仍归自己的宫不可丢失。若对手也已无法连宫，用这个下界判胜负。
    if (grid.lead) {
      const bool can = grid.scores[possible[p]], rival = grid.scores[possible[p ^ 1]];
      if (!rival) {
        const int edge = pop(secure[p]) - pop(possible[p ^ 1]);
        if (edge > 0) return {1, 1, can ? 0 : 81 - state.ply};
        if (!edge) low = 0;
      }
      if (!can) {
        const int edge = pop(secure[p ^ 1]) - pop(possible[p]);
        if (edge > 0) return {-1, -1, rival ? 0 : 81 - state.ply};
        if (!edge) high = 0;
      }
      if (low >= high || low >= beta || high <= alpha) return {low, high};
      beta = min(beta, high);
    }
    if (standard) {
      const bool can = points(possible[p]);
      const bool rival = points(possible[p ^ 1]);
      if (!can && !rival) {
        if (dead) *dead = true;
        return {0, 0};
      }
      if (!can) {
        if (alpha >= 0) return {-1, 0};
        high = beta = 0;
      } else if (!rival) {
        if (beta <= 0) return {0, 1};
        low = 0;
      }
    }
    Bounds best{low, -1};
    int finish = 0;
    if (local || cross) {
      const int empty = state.boards[state.next].empty();
      finish = finishing(empty);
      if (finish) {
        const int end = finishScore(finish);
        if (end == 1 || finish == empty) return {end, end, 1};
        if (!end) best = {0, 0, 1};
        if (best.low >= beta) return {best.low, 1};
      }
    }
    if (countLocal) {
      // 宫内计分的得分只增不减。把全部空格让给落后方仍追不上时，胜负已定。
      if (possible[p] > 0) return {1, 1};
      if (possible[p ^ 1] > 0) return {-1, -1};
      if (!local && (!possible[p] || !possible[p ^ 1])) {
        // 必须下满时，平分后的用子数与兜底裁决已经确定。
        const int side = p ^ ((grid.n * grid.n - state.ply) & 1);
        const int tie = outcome(Turn::scoringResult(0, side), p);
        if (!possible[p]) low = tie;
        if (!possible[p ^ 1]) high = tie;
        if (low >= high || low >= beta || high <= alpha) return {low, high};
        beta = min(beta, high);
        best.low = low;
      }
    }
    Key id;
    Proof cached;
    Record *hit = memo && depth > 2 && (state.next == grid.n ||
      pop(state.boards[state.next].empty()) > 1) ? lookup(id) : nullptr;
    Frame frame;
    bool saved = restore(frame, Verdict);
    if (saved || (hit && hit->key == id)) {
      cached.value = saved ? frame.prior : hit->proof.value;
      if (cached.value.known() || cached.value.low >= beta || cached.value.high <= alpha) return cached.value;
      alpha = max(alpha, int(cached.value.low));
      beta = min(beta, int(cached.value.high));
    }
    auto save = [&](Bounds v) {
      if (grid.lead && v.known() && v.low && !grid.scores[possible[p ^ (v.low < 0)]])
        v.steps = 81 - state.ply;
      if (!hit || (v.low == -1 && v.high == 1)) return v;
      cached.value = {max(cached.value.low, v.low), min(cached.value.high, v.high), v.steps};
      store(*hit, id, cached);
      return cached.value;
    };
    const int legal = state.legal();
    Span longest;
    bool seenLoss = finish;
    if (finish) longest = 1;
    const int focus = favor(legal);
    if (saved) {
      best = frame.best;
      longest = frame.longest;
      seenLoss = frame.seen;
    }
    for (int bits = saved ? frame.boards : legal; bits;) {
      const int b = first((focus & bits) ? focus & bits : bits);
      bits ^= 1 << b;
      int empty = saved ? frame.cells : distinct(b, state.boards[b].empty() & ~finish);
      int preferred = saved ? frame.preferred : 0;
      saved = false;
      while (empty) {
        if (!preferred) preferred = priority(b, empty);
        const int c = first(preferred);
        const bool stop = out();
        const Bounds v = stop ? Bounds{} : after(b, c, depth, max(alpha, int(best.low)), beta);
        if (stop || paused) {
          if (extending) {
            paused = true;
            trail.push({Verdict, bits | (1 << b), empty, preferred, best, cached.value, longest, seenLoss});
          }
          return {max(int(best.low), int(v.low)), high};
        }
        empty ^= 1 << c;
        preferred &= empty;
        if (v.high == -1) {
          if (seenLoss) longest.longest(v.steps);
          else longest = v.steps;
          seenLoss = true;
        }
        const bool unique = v.low > best.high && !bits && !empty;
        best.low = max(best.low, v.low);
        best.high = max(best.high, v.high);
        if (best.low >= beta) {
          if ((standard || grid.lead) && !Wide) killer[state.ply][b] = 1 << c;
          if (best.low != 1) return save({best.low, high});
          // 一个胜着给出上界。仍有其他可能胜着时，不能断言这是最快的路线。
          const int least = unique || v.steps.most == 1 ? v.steps.least :
            standard ? 3 : grid.lead ? min(3, 81 - state.ply) : local || cross ? 2 : 1;
          return save({1, 1, {least, v.steps.most}});
        }
      }
    }
    if (best.high == -1) best.steps = longest;
    if (!high && best.high > 0) best.high = 0;
    return save(best);
  }

  // 在已确定胜负的前提下，搜索胜方能否在 cap 手内结束。未超时的失败也是下界证明。
  int distance(int target, int cap, int floor, int *witness = nullptr) {
    if (cap <= 0) return 0;
    if (reply.nodes >= u32(limit) || reply.timedOut) {
      paused = extending;
      return 0;
    }
    if ((standard || grid.lead) && winsNow()) return target > 0 ? 1 : 0;
    if (grid.lead && cap < 81 - state.ply &&
        (cap < (target > 0 ? 3 : 2) || !grid.scores[possible[state.side ^ (target < 0)]])) return 0;
    if (standard) {
      if (cap < (target > 0 ? 3 : 2) || !points(possible[state.side ^ (target < 0)])) return 0;
      // 对方只有一手机会时，当前必须已存在能同时拿宫、连宫的威胁。
      if (cap <= 3 && target < 0) {
        const int q = state.side ^ 1;
        int bits = grid.winning(state.own[q]) & state.open[0];
        while (bits && !state.boards[first(bits)].wins(q)) bits &= bits - 1;
        if (!bits) return 0;
      }
    }
    if ((local || cross) && cap == 1) {
      const auto &board = state.boards[state.next];
      const int empty = board.empty();
      const int finish = finishing(empty);
      return finish && (target > 0 || finish == empty) && finishScore(finish) == target;
    }
    Key id;
    Proof cached;
    Record *hit = memo ? lookup(id) : nullptr;
    Frame frame;
    bool saved = restore(frame, Tempo);
    if (!saved && hit && hit->key == id) {
      cached = hit->proof;
      if (target < cached.value.low || target > cached.value.high || cached.excluded[target > 0] >= cap) return 0;
      const auto d = cached.value.steps;
      if (d.least > cap) return 0;
      if (d.exact() || (d.most && d.most <= floor)) return d.most;
    }
    auto failed = [&]() {
      if (hit && !out()) {
        cached.excluded[target > 0] = cap;
        store(*hit, id, cached);
      }
      return 0;
    };
    int best = saved ? frame.distance : 0;
    int finish = 0;
    if (saved) cap = frame.cap;
    else if (local || cross) {
      const int empty = state.boards[state.next].empty();
      finish = finishing(empty);
      if (finish) {
        const int end = finishScore(finish);
        if (target > 0) {
          if (end == 1) return 1;
          if (finish == empty) return failed();
        } else {
          if (end >= 0) return failed();
          if (finish == empty) return 1;
          best = 1;
        }
      }
    }
    const int focus = favor(state.legal());
    for (int bits = saved ? frame.boards : state.legal(); bits;) {
      const int b = first((focus & bits) ? focus & bits : bits);
      bits ^= 1 << b;
      int empty = saved ? frame.cells : distinct(b, state.boards[b].empty() & ~finish);
      int preferred = saved ? frame.preferred : 0;
      saved = false;
      while (empty) {
        if (!preferred) preferred = priority(b, empty);
        const int c = first(preferred);
        const bool stop = out();
        const int n = stop ? 0 : play(b, c, [&](int result, int side) {
          if (result) return outcome(result, side) == target ? 1 : 0;
          const int d = distance(-target, cap - 1, (target < 0 ? max(floor, best) : floor) - 1);
          return d ? d + 1 : 0;
        });
        if (stop || paused) {
          if (witness) *witness = best;
          if (extending) {
            paused = true;
            Frame pending{Tempo, bits | (1 << b), empty, preferred};
            pending.cap = cap;
            pending.distance = best;
            trail.push(pending);
          }
          return 0;
        }
        empty ^= 1 << c;
        preferred &= empty;
        if (target > 0) {
          if (!n) continue;
          if (n <= floor || n <= (standard || grid.lead ? 3 : 1)) return n;
          best = n;
          cap = n - 1;
        } else {
          if (!n) return failed();
          best = max(best, n);
        }
      }
    }
    if (!best) return failed();
    // 最后一个应手若因时限返回 0，之前找到的路线仍可能被它推翻。
    if (!extending && out()) {
      if (witness) *witness = best;
      return 0;
    }
    if (hit && best > floor) {
      cached.value = {target, target, best};
      store(*hit, id, cached);
    }
    return best;
  }

  void measure(int cap, int quota = 0) {
    for (int i = 0; i < reply.count; ++i) {
      const auto &c = reply.children[i];
      auto &d = proofs[i];
      if (c[1] != c[2] || !c[1] || (d.most && d.least == d.most) || d.least > cap) continue;
      if (out()) return;
      const int total = limit;
      if (quota) limit = min(total, int(reply.nodes) + quota);
      const int bound = d.most ? min(cap, d.most - 1) : cap;
      if (extending) {
        if (bound != trail.bound) trail.size = 0;
        trail.bound = bound;
      }
      int witness = 0;
      const int n = play(c[0] / grid.n, c[0] % grid.n, [&](int, int) {
        return distance(-c[1], bound - 1, d.least - 1, &witness);
      });
      if (n) d.narrow(n + 1);
      else if (extending ? !paused : !out()) {
        // 大盘连线只能在获胜方自己的回合完成。
        d.least = bound + 1;
        if (standard && (d.least & 1) != (c[1] == 1)) ++d.least;
      } else if (witness) {
        // 已查完的应手可证明对方至少能拖多久，或至多几步能赢，不能直接当作最优长度。
        if (c[1] > 0) d.narrow({witness + 1, 0});
        else {
          d.narrow({0, witness + 1});
          if (extending) trail.bound = witness;
        }
      }
      limit = total;
    }
  }

  // 最快关闭一宫所需的落子数，暂不计交替行棋和指引的限制。
  static int closeCost(const Local &l, int n) {
    int least = n;
    for (int i = 0; i < grid.count && least > 2; ++i) {
      const int line = grid.lines[i];
      if (!(l.marks[0] & line) || !(l.marks[1] & line))
        least = min(least, pop(l.empty() & line));
    }
    return least;
  }

  // 双方落子都会封宫的格至多能填一个。如果指引宫本手必封，即使还有空格也只算一手。
  int closeLimit(int b, int take, int block, int empty) const {
    if (state.next == b && take == empty) return 1;
    const int both = take & block;
    if (!both) return pop(empty);
    // 同时能让双方封宫的格只能留到最后。若其余格中一方必须占的格已经能连线，还得再少走一手。
    const auto &l = state.boards[b];
    const int p = state.side;
    const bool forced = points(l.marks[p] | (block ^ both)) || points(l.marks[p ^ 1] | (take ^ both));
    return pop(empty ^ both) + !forced;
  }

  struct DrawRange {
    int least = 0, most = 0;
    int count() const { return most ? most - least + 1 : 0; }
    u32 mask() const { return most && most <= 32 ? (~0u >> (32 - most)) & (~0u << (least - 1)) : 0; }
  };

  // 自由换宫且只比大盘连线时，保和必走到所有宫关闭。放宽行棋次序可得安全区间。
  DrawRange drawRange() const {
    DrawRange range;
    if (!standard || request.end) return range;
    for (int open = state.open[0]; open; open &= open - 1) {
      const int b = first(open);
      const auto &l = state.boards[b];
      const int n = pop(l.empty());
      if (n == 1 || !((open & -open) & (possible[0] | possible[1]))) {
        range.least += n;
        range.most += n;
      } else {
        const int take = l.wins(state.side), block = l.wins(state.side ^ 1);
        range.least += take || block ? 1 : closeCost(l, n);
        range.most += closeLimit(b, take, block, l.empty());
      }
    }
    return range;
  }

  // 已知当前局面双方都能保和。只要排除了应手方的必胜，就能安全地收入这条保和路线。
  template<int N>
  bool draws(u32 *result, int depth, bool dead = false, u32 known = 0) {
    Frame frame;
    bool saved = restore(frame, Draw, result, N * sizeof(u32));
    Key id;
    Record *hit = memo ? lookup(id) : nullptr;
    if (!saved && hit && hit->key == id && hit->proof.excluded[0] == CompleteDraw) {
      __builtin_memcpy(result, lengthsTable[hit - memo], sizeof(Lengths));
      return true;
    }
    // known 来自祖先已找到的保和长度，不能把它们当成本分支的证明。
    // 仅对不超过 32 手的全集查询向下传掩码，区间以外的分支也无需访问。
    const DrawRange range = drawRange();
    const u32 need = allDraws ? range.mask() : 0;
    const u32 excluded = hit && hit->key == id && hit->proof.excluded[0] == ExcludedDraw
      ? lengthsTable[hit - memo][0] : 0;
    known = (known | excluded) & need;
    auto missing = [&]() { return need & ~(known | result[0]); };
    if (need && !saved && !missing()) return true;
    if (range.count() == 1) {
      result[(range.most - 1) / 32] |= 1u << ((range.most - 1) & 31);
      return true;
    }
    auto complete = [&]() {
      if (hit && !(known & ~(excluded | result[0]))) {
        store(*hit, id, {{0, 0}, {CompleteDraw, 0}});
        __builtin_memcpy(lengthsTable[hit - memo], result, sizeof(Lengths));
      } else if (hit && missing()) {
        // 别处找到的长度在本分支未必可达。此时只缓存本轮能排除的长度。
        store(*hit, id, {{0, 0}, {ExcludedDraw, 0}});
        lengthsTable[hit - memo][0] = excluded | missing();
      }
      return true;
    };
    for (int boards = saved ? frame.boards : state.legal(); boards; boards &= boards - 1) {
      const int b = first(boards);
      const int empty = saved ? frame.cells : distinct(b, state.boards[b].empty());
      saved = false;
      int take = 0;
      u32 canTake = 0, canPass = ~0u;
      if (need) {
        const auto &l = state.boards[b];
        take = l.wins(state.side);
        const int block = l.wins(state.side ^ 1);
        if ((take || block) && pop(l.empty()) > 1) {
          // 不封宫便来不及达到最短长度。立即封宫则少填本宫其他空格。
          canPass = need & (need - 1);
          const int most = closeLimit(b, take, block, l.empty());
          canTake = need & (~0u >> (32 - range.most + most - 1));
        } else take = 0;
      }
      int mark = 0;
      for (int cells = empty; cells; cells ^= mark) {
        const int chosen = cells & take;
        // 查全保和长度时先试封宫，再试指向开放宫的格，减少自由换宫的分支。
        const int forced = need && direct ? cells & state.open[0] : 0;
        const int c = first(chosen ? chosen : forced ? forced : cells);
        mark = 1 << c;
        // 中断路径要先恢复，避免跳过尚未从 trail 弹出的子问题。
        if (need && !(extending && trail.size) && !((take & mark ? canTake : canPass) & missing())) continue;
        const bool stop = out();
        const bool done = !stop && play(b, c, [&](int end, int) {
          if (end) {
            if (end == 3) result[0] |= 1;
            return true;
          }
          bool forcedDraw = dead;
          if (!forcedDraw && !(extending && trail.waiting(Draw))) {
            // 走子后若保和长度已不可能补齐缺项，无需先判断这条分支能否保和。
            if (need && !(extending && trail.size)) {
              const auto childRange = drawRange();
              if (childRange.most && childRange.most <= 32 && !((missing() >> 1) & childRange.mask())) return true;
            }
            const auto v = search(depth - 1, 0, 1, &forcedDraw);
            if (paused) return false;
            if (v.low > 0) return true;
            if (v.high > 0) return false;
          }
          u32 child[N]{};
          const bool full = draws<N>(child, depth - 1, forcedDraw, need ? (known | result[0]) >> 1 : 0);
          append<N>(result, child);
          return full;
        });
        if (need) {
          if (!paused && !missing()) return complete();
        } else if (range.most || !allDraws) {
          int found = 0;
          for (int k = 0; k < N; ++k) found += pop(result[k]);
          if (range.most && found == range.count() && !paused) return complete();
          if (!allDraws && found >= 2 && !paused) return false;
        }
        if (!done) {
          if (extending) {
            paused = true;
            trail.push({Draw, boards, cells}, result, N * sizeof(u32));
          }
          return false;
        }
      }
    }
    return complete();
  }

  template<int N>
  static void append(u32 *result, const u32 *child) {
    result[0] |= child[0] << 1;
    for (int i = 1; i < N; ++i) result[i] |= (child[i] << 1) | (child[i-1] >> 31);
  }

  bool needDraw(int i) const {
    const auto &c = reply.children[i];
    const auto &d = proofs[i];
    if (c[1] || c[2] || d.complete) return false;
    if (allDraws) return true;
    int count = 0;
    for (u32 bits : d.draws) count += pop(bits);
    return count < 2;
  }

  template<int N>
  void measureDraws(int left, int quota = 0) {
    int pending = 0;
    for (int i = 0; i < reply.count; ++i) pending += needDraw(i);
    for (int i = 0; pending && i < reply.count; ++i) {
      const auto &c = reply.children[i];
      auto &d = proofs[i];
      if (!needDraw(i)) continue;
      if (out()) return;
      const int total = limit;
      const int share = quota ? quota : max(1, (limit - int(reply.nodes)) / pending);
      --pending;
      limit = min(total, int(reply.nodes) + share);
      u32 child[N]{};
      d.complete = play(c[0] / grid.n, c[0] % grid.n, [&](int, int) {
        return draws<N>(child, left - 1);
      });
      append<N>(d.draws, child);
      limit = total;
    }
  }

  void collectDraws(int left, int quota = 0) {
    if constexpr (!Wide) measureDraws<3>(left, quota);
    else if (left <= 32) measureDraws<1>(left, quota);
    else measureDraws<WORDS>(left, quota);
  }

  void solve(Goal goal, bool reuse = false) {
    const bool steps = goal != OutcomeOnly;
    // 不禁落且允许改选宫时，和棋只能在填满棋盘或达到步数上限时发生。
    const bool fixedDraw = request.both(Never) && !request.end && !request.allOwned;
    const bool fixedEnd = fixedDraw && !request.macroWin && !request.target &&
      !request.goalScore && !request.goalLocal && !request.goalCross;
    allDraws = goal == AllDraws;
    limit = request.work;
    const int features = request.proofFeatures(limit);
    reply.kernel = features;
    standard = features & MacroProof;
    direct = !request.end && request.identity();
    local = features & PointProof;
    // local 可批量结算，countLocal 还包括填满后才结算的宫内计分。
    countLocal = local || (fixedEnd && grid.profile == PointsPlay);
    cross = features & CrossOrder;
    if (!extending && steps) memset(proofs, 0, sizeof(StepProof) * reply.count);
    int left = grid.n * grid.n - state.ply;
    if (request.limit) left = min(left, request.limit - state.ply);
    if (countLocal) for (int b = 0; b < grid.n; ++b)
      for (int p = 0; p < 2; ++p) possible[p] += floorScore(state.boards[b].marks[p]);
    if (grid.lead) {
      possible[0] = possible[1] = grid.full;
      for (int b = 0; b < grid.n; ++b)
        for (int p = 0; p < 2; ++p) territory(p, b, state.boards[b].marks[p]);
    }
    if (standard) {
      left = 0;
      // 一手只会使对手失去一宫的成线机会，或直接决定该宫的归属。
      for (int p = 0; p < 2; ++p) possible[p] = state.own[p];
      for (int open = state.open[0]; open; open &= open - 1) {
        const auto &l = state.boards[first(open)];
        left += pop(l.empty());
        for (int p = 0; p < 2; ++p)
          if (points(grid.full ^ l.marks[p ^ 1])) possible[p] |= open & -open;
      }
    }
    if constexpr (Wide) {
      int available = 0;
      for (int bits = state.anyOpen(); bits; bits &= bits - 1) available += pop(state.boards[first(bits)].empty());
      left = min(left, available);
      if (features & Transpositions) reuse = indexRemaining(reuse);
    }
    if (!reuse && ++generation == 0) tableSize = 0;
    if (features & Transpositions) {
      const int size = max(reuse ? tableSize : 0, left <= 8 ? 512 : left <= 12 || limit < 200000 ? 4096 : 32768);
      if (reserve((size * (sizeof(Record) + (steps && !fixedDraw ? sizeof(Lengths) : 0)) + SLOT - 1) / SLOT)) {
        memo = reinterpret_cast<Record *>(storage);
        if (steps && !fixedDraw) lengthsTable = reinterpret_cast<Lengths *>(memo + size);
        if (size != tableSize) {
          memset(memo, 0, size * sizeof(Record));
          generation = 1;
        }
        tableSize = size;
        mask = size - 1;
        if (!Wide) for (int b = 0; b < grid.n; ++b) update(b);
      } else reply.kernel &= ~Transpositions;
    }
    if (!extending) for (int i = 0; i < reply.count; ++i) {
      reply.children[i][1] = -1;
      reply.children[i][2] = 1;
    }
    // 所有候选先查短变化，避免一个难解分支独占整步的时间。
    auto round = [&](int d, int quota) {
      const int total = limit;
      bool complete = true;
      for (int i = 0; i < reply.count; ++i) {
        auto &c = reply.children[i];
        if (c[1] == c[2] && d != 1) continue;
        if (out()) return false;
        if (quota) limit = min(total, int(reply.nodes) + quota);
        const Bounds v = after(c[0] / grid.n, c[0] % grid.n, d, -1, 1);
        limit = total;
        c[1] = max(c[1], int(v.low));
        c[2] = min(c[2], int(v.high));
        if (c[1] != c[2]) complete = false;
        else if (steps && c[1]) {
          // 每手至少填一格。连宫只能在胜方自己的回合完成。
          const int last = left - int(standard && (left & 1) != (c[1] == 1));
          proofs[i].narrow({fixedEnd ? left : 1, last});
          proofs[i].narrow(v.steps);
        } else if (steps && (fixedDraw || v.steps.exact())) {
          proofs[i].mark(fixedDraw ? left : v.steps.least);
          proofs[i].complete = 1;
        }
      }
      reply.visits = d;
      return complete;
    };
    if (extending) {
      // 只续算指定候选。先前仅求胜负时可能还没记录直接终局的一手。
      const auto &c = reply.children[0];
      const Phase phase = c[1] != c[2] ? Verdict : c[1] ? Tempo : Draw;
      if (!trail.waiting(phase)) trail.size = 0;
      if (!trail.size) round(1, 0);
      if (c[1] != c[2]) round(left, 0);
    } else {
      bool complete = false;
      for (int d = 1; !complete && d <= min(3, left); ++d) complete = round(d, 0);
      if (!complete && left > 3 && limit >= 4096) {
        if (steps) measure(3);
        // 先均分一小部分预算，让容易证明的结果和步数不受候选顺序影响。
        const int quota = limit / ((standard ? 8 : 16) * reply.count);
        if (reply.count > 1 && quota) {
          complete = round(left, quota);
          if (steps && !complete) {
            measure(left, quota);
            collectDraws(left, quota);
          }
        }
      }
      if (!complete && left > 3) round(left, 0);
    }
    if (!steps || left < 2 || paused) return;
    for (int d = 4; d < left && !paused; d *= 2) measure(d);
    if (paused) return;
    measure(left);
    collectDraws(left);
    // 后面的候选若提前完成，把余量再分给先前未查完的和着。
    if (allDraws && !extending && !out()) collectDraws(left);
  }
};

static int run(Goal goal, bool reuse, int move, Bounds seed) {
  if (!request.valid()) return -1;
  grid.configure();
  reuse = sameRules(reuse);
  rootMoves.prepare(false);
  if (!rootMoves.count) return -1;
  continuation = 0;
  interval = 128;
  countdown = 1;
  memset(&reply, 0, __builtin_offsetof(Reply, children));
  if (move >= 0) {
    if (move >= grid.n * grid.n) return -1;
    move = representativeOf(rootMoves.sym, move);
    int j = 0;
    while (j < rootMoves.count && rootMoves.items[j] != move) ++j;
    if (j == rootMoves.count) return -1;
    reply.count = 1;
    auto &c = reply.children[0];
    c[0] = move;
    c[1] = seed.low;
    c[2] = seed.high;
    proofs[0] = {};
    proofs[0].narrow(seed.steps);
  } else {
    reply.count = rootMoves.count;
    for (int i = 0; i < reply.count; ++i) reply.children[i][0] = rootMoves.items[i];
  }
  auto start = [&](auto &solver) {
    solver.extending = move >= 0;
    solver.state.init();
    solver.solve(goal, reuse);
  };
  if (grid.n > 9) { Solver<true> solver; start(solver); }
  else { Solver<false> solver; start(solver); }
  if (move >= 0 && trail.size)
    reply.reused = __builtin_offsetof(Trail, data) + trail.size;
  return 1;
}
}
