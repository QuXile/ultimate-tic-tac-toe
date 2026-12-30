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

struct Solver {
  general::State state{};
  int limit;
  bool extending = false, paused = false;

  bool restore(Frame &frame, Phase phase, u32 *draws = nullptr, int bytes = 0) const {
    if (!extending || !trail.waiting(phase)) return false;
    trail.pop(frame, draws, bytes);
    return true;
  }
  int killer[81][9]{};
  bool standard, local, cross, allDraws;
  int possible[2]{};

  // 小盘的置换表逐宫核对双方占位、归属、禁落和指引，哈希只用于定位。
  struct Record {
    u32 flags, cells[9];
    Bounds value;
    uint8_t excluded[2]; // 分别排除了对手、本方在多少步内强制获胜
    u32 draws[3];
    bool drawn() const { return draws[0] || draws[1] || draws[2]; }
  };
  Record *memo = nullptr;
  u32 mask;
  Record *lookup(Record &key) const {
    key.flags = 1 + state.next + 16 * state.side + (standard ? 0 : 32 * (state.last + 1));
    if (standard) {
      key.flags |= (state.open[0] << 5) | (state.own[0] << 14) | (u32(state.own[1]) << 23);
      u32 hash = key.flags;
      for (int bits = state.open[0]; bits; bits &= bits - 1) {
        const int b = first(bits);
        const auto &l = state.boards[b];
        key.cells[b] = l.marks[0] | (l.marks[1] << 9);
        hash = (hash ^ key.cells[b]) * 16777619u;
      }
      return &memo[(hash ^ (hash >> 16)) & mask];
    }
    u32 hash = key.flags;
    for (int b = 0; b < grid.n; ++b) {
      const auto &l = state.boards[b];
      const u32 marks = l.marks[0] | (l.marks[1] << 9);
      key.cells[b] = (local || cross) ? marks : marks |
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
  auto play(int b, int c, const Evaluate &evaluate) {
    ++reply.nodes;
    const Turn before = state;
    const Local here = state.boards[b];
    const int x = possible[0], o = possible[1];
    int result;
    if (standard) {
      ++state.ply;
      auto &local = state.boards[b];
      result = state.advance<Standard>(local, b, c, local.put(state.side, c), 0);
      if (result < 0) result = 3;
      if (!result) {
        const int bit = 1 << b;
        if (!(state.open[0] & bit)) {
          possible[before.side] &= ~bit | state.own[before.side];
          possible[state.side] &= ~bit;
        } else if (!grid.points(grid.full ^ local.marks[before.side])) {
          possible[state.side] &= ~bit;
        }
      }
    } else if (local || cross) result = state.Turn::put<Scoring>(state.boards, b, c);
    else result = state.put(b, c);
    const auto value = evaluate(result, before.side);
    if (standard) { possible[0] = x; possible[1] = o; }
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

  int priority(int b, int empty) const {
    if (!(empty & (empty - 1))) return empty;
    const Local &l = state.boards[b];
    const int p = state.side;
    if (standard) {
      const int last = grid.n <= 9 ? killer[state.ply][b] & empty : 0;
      if (last) return last;
      if (l.wins(p)) return l.wins(p);
    }
    if (cross) {
      const int finish = empty & ~state.open[p];
      if (finish) return finish;
      const int last = grid.n <= 9 ? killer[state.ply][b] & empty : 0;
      if (last) return last;
    }
    if (!local && !cross) return l.wins(p) | l.wins(p ^ 1);
    // 计分时优先看能得分、能挡线、对手应手少的走法。排序不参与证明。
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
    for (int targets = state.legal() & grid.winning(state.own[state.side]); targets; targets &= targets - 1)
      if (state.boards[first(targets)].wins(state.side)) return true;
    return false;
  }

  Bounds search(int depth, int alpha, int beta, bool *dead = nullptr) {
    if (out()) {
      paused = extending;
      return {};
    }
    const int p = state.side;
    int low = -1, high = 1;
    if (standard) {
      if (winsNow()) return {1, 1, 1};
      const bool can = grid.points(possible[p]);
      const bool rival = grid.points(possible[p ^ 1]);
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
        if (result == p + 1) return {1, 1, 1};
        if (result == 3) best = {0, 0, 1};
      }
      if (finish == empty) return {best.low, best.high, 1};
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
    Frame frame;
    bool saved = restore(frame, Verdict);
    if (saved || (hit && equal(*hit, key))) {
      key.value = saved ? frame.prior : hit->value;
      if (key.value.known() || key.value.low >= beta || key.value.high <= alpha) return key.value;
      alpha = max(alpha, int(key.value.low));
      beta = min(beta, int(key.value.high));
    }
    auto save = [&](Bounds v) {
      if (!hit || (v.low == -1 && v.high == 1)) return v;
      key.value = {max(key.value.low, v.low), min(key.value.high, v.high), v.steps};
      *hit = key;
      return key.value;
    };
    const int legal = state.legal();
    Span longest;
    bool seenLoss = finish;
    if (finish) longest = 1;
    int focus = 0;
    if (standard && (legal & (legal - 1))) {
      for (int bits = legal; bits; bits &= bits - 1)
        if (state.boards[first(bits)].wins(p)) focus |= bits & -bits;
    }
    if (saved) {
      best = frame.best;
      longest = frame.longest;
      seenLoss = frame.seen;
    }
    for (int bits = saved ? frame.boards : legal; bits;) {
      const int b = first((focus & bits) ? focus & bits : bits);
      bits ^= 1 << b;
      int empty = saved ? frame.cells : state.boards[b].empty() & ~finish;
      int preferred = saved ? frame.preferred : priority(b, empty);
      saved = false;
      while (empty) {
        const int c = first((preferred & empty) ? preferred & empty : empty);
        const bool stop = out();
        const Bounds v = stop ? Bounds{} : after(b, c, depth, max(alpha, int(best.low)), beta);
        if (stop || paused) {
          if (extending) {
            paused = true;
            trail.push({Verdict, bits | (1 << b), empty, preferred, best, key.value, longest, seenLoss});
          }
          return {max(int(best.low), int(v.low)), high};
        }
        empty ^= 1 << c;
        if (v.high == -1) {
          if (seenLoss) longest.longest(v.steps);
          else longest = v.steps;
          seenLoss = true;
        }
        const bool unique = v.low > best.high && !bits && !empty;
        best.low = max(best.low, v.low);
        best.high = max(best.high, v.high);
        if (best.low >= beta) {
          if ((standard || cross) && grid.n <= 9) killer[state.ply][b] = 1 << c;
          if (best.low != 1) return save({best.low, high});
          // 一个胜着给出上界。仍有其他可能胜着时，不能断言这是最快的路线。
          const int least = unique || v.steps.most == 1 ? v.steps.least : standard ? 3 : 1;
          return save({1, 1, {least, v.steps.most}});
        }
        // 直接结算未能截断时，余下的跨宫应手仍按战术顺序搜索。
        if (cross && (preferred & ~state.open[p]) && !(preferred & empty)) preferred = priority(b, empty);
      }
    }
    if (best.high == -1) best.steps = longest;
    if (!high && best.high > 0) best.high = 0;
    return save(best);
  }

  // 在已确定胜负的前提下，搜索胜方能否在 cap 手内结束。未超时的失败也是下界证明。
  int distance(int target, int cap, int floor, int *witness = nullptr) {
    if (cap <= 0) return 0;
    if (out()) {
      paused = extending;
      return 0;
    }
    if (standard) {
      if (winsNow()) return target > 0 ? 1 : 0;
      if (cap < (target > 0 ? 3 : 2) || !grid.points(possible[state.side ^ (target < 0)])) return 0;
    }
    if ((local || cross) && cap == 1) {
      const auto &board = state.boards[state.next];
      const int empty = board.empty();
      if (!(empty & ~state.open[0]) && empty != (1 << state.next)) return 0;
    }
    Record key{};
    Record *hit = memo ? lookup(key) : nullptr;
    Frame frame;
    bool saved = restore(frame, Tempo);
    if (!saved && hit && equal(*hit, key)) {
      if (target < hit->value.low || target > hit->value.high || hit->excluded[target > 0] >= cap) return 0;
      key = *hit;
      const auto d = key.value.steps;
      if (d.least > cap) return 0;
      if (d.exact() || (d.most && d.most <= floor)) return d.most;
    }
    auto failed = [&]() {
      if (hit && !out()) {
        key.excluded[target > 0] = cap;
        *hit = key;
      }
      return 0;
    };
    int best = saved ? frame.distance : 0;
    if (saved) cap = frame.cap;
    for (int boards = saved ? frame.boards : state.legal(); boards; boards &= boards - 1) {
      const int b = first(boards);
      int empty = saved ? frame.cells : state.boards[b].empty();
      const int preferred = saved ? frame.preferred : priority(b, empty);
      saved = false;
      while (empty) {
        const int c = first((preferred & empty) ? preferred & empty : empty);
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
            Frame pending{Tempo, boards, empty, preferred};
            pending.cap = cap;
            pending.distance = best;
            trail.push(pending);
          }
          return 0;
        }
        empty ^= 1 << c;
        if (target > 0) {
          if (!n) continue;
          if (n <= floor || n <= (standard ? 3 : 1)) return n;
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
      key.value = {target, target, best};
      *hit = key;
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

  // 已知当前局面双方都能保和。只要排除了应手方的必胜，就能安全地收入这条保和路线。
  template<int N>
  bool draws(u32 *result, int depth, bool dead = false) {
    Frame frame;
    bool saved = restore(frame, Draw, result, N * sizeof(u32));
    Record key{};
    Record *hit = memo ? lookup(key) : nullptr;
    if constexpr (N == 3) if (!saved && hit && equal(*hit, key) && hit->drawn()) {
      __builtin_memcpy(result, hit->draws, N * sizeof(u32));
      return true;
    }
    auto complete = [&]() {
      if constexpr (N == 3) if (hit) {
        key.value = {0, 0};
        __builtin_memcpy(key.draws, result, N * sizeof(u32));
        *hit = key;
      }
      return true;
    };
    // 自由换宫且只比大盘连线时，保和必走到所有宫关闭。
    // 每宫至多填完空格。能提前关闭的宫至少还需一手，无现成威胁则至少两手。
    int lengths = 0;
    if (standard && !request.end) {
      int rest = 0;
      lengths = 1;
      for (int open = state.open[0]; open; open &= open - 1) {
        const auto &l = state.boards[first(open)];
        const int n = pop(l.empty());
        rest += n;
        if (n > 1 && ((open & -open) & (possible[0] | possible[1])))
          lengths += n - (l.wins(0) || l.wins(1) ? 1 : 2);
      }
      if (lengths == 1) {
        result[(rest - 1) / 32] |= 1u << ((rest - 1) & 31);
        return true;
      }
    }
    for (int boards = saved ? frame.boards : state.legal(); boards; boards &= boards - 1) {
      const int b = first(boards);
      const int empty = saved ? frame.cells : state.boards[b].empty();
      saved = false;
      for (int cells = empty; cells; cells &= cells - 1) {
        const bool stop = out();
        const bool done = !stop && play(b, first(cells), [&](int end, int) {
          if (end) {
            if (end == 3) result[0] |= 1;
            return true;
          }
          bool forcedDraw = dead;
          if (!forcedDraw && !(extending && trail.waiting(Draw))) {
            const auto v = search(depth - 1, 0, 1, &forcedDraw);
            if (paused) return false;
            if (v.low > 0) return true;
            if (v.high > 0) return false;
          }
          u32 child[N]{};
          const bool full = draws<N>(child, depth - 1, forcedDraw);
          append<N>(result, child);
          return full;
        });
        if (lengths || !allDraws) {
          int found = 0;
          for (int k = 0; k < N; ++k) found += pop(result[k]);
          if (lengths && found == lengths && !paused) return complete();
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

  void solve(Goal goal, bool reuse = false) {
    const bool steps = goal != OutcomeOnly;
    allDraws = goal == AllDraws;
    limit = request.work;
    const int features = request.proofFeatures(limit);
    reply.kernel = features;
    standard = features & MacroProof;
    local = features & PointProof;
    cross = features & CrossOrder;
    if (!extending && steps) memset(proofs, 0, sizeof(StepProof) * reply.count);
    int left = grid.n * grid.n - state.ply;
    if (request.limit) left = min(left, request.limit - state.ply);
    if (standard) {
      left = 0;
      // 一手只会使对手失去一宫的成线机会，或直接决定该宫的归属。
      for (int p = 0; p < 2; ++p) possible[p] = state.own[p];
      for (int open = state.open[0]; open; open &= open - 1) {
        const auto &l = state.boards[first(open)];
        left += pop(l.empty());
        for (int p = 0; p < 2; ++p)
          if (grid.points(grid.full ^ l.marks[p ^ 1])) possible[p] |= open & -open;
      }
    }
    if (!reuse) tableSize = 0;
    if (features & Transpositions) {
      const int size = max(tableSize, left <= 8 ? 512 : left <= 12 || limit < 200000 ? 4096 : 32768);
      if (reserve((size * sizeof(Record) + SLOT - 1) / SLOT)) {
        memo = reinterpret_cast<Record *>(storage);
        if (size != tableSize) memset(memo, 0, size * sizeof(Record));
        tableSize = size;
        mask = size - 1;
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
          proofs[i].narrow({1, last});
          proofs[i].narrow(v.steps);
        } else if (steps && v.steps.exact()) {
          proofs[i].mark(v.steps.least);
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
            if (grid.n <= 9) measureDraws<3>(left, quota);
            else measureDraws<WORDS>(left, quota);
          }
        }
      }
      if (!complete && left > 3) round(left, 0);
    }
    if (!steps || left < 2 || paused) return;
    for (int d = 4; d < left && !paused; d *= 2) measure(d);
    if (paused) return;
    measure(left);
    if (grid.n <= 9) measureDraws<3>(left);
    else measureDraws<WORDS>(left);
  }
};

static int run(Goal goal, bool reuse, int move, Bounds seed) {
  if (!request.valid()) return -1;
  grid.configure();
  rootMoves.prepare(false);
  if (!rootMoves.count) return -1;
  continuation = 0;
  interval = 256;
  countdown = 1;
  memset(&reply, 0, __builtin_offsetof(Reply, children));
  Solver solver;
  if (move >= 0) {
    if (move >= grid.n * grid.n) return -1;
    move = representativeOf(rootMoves.sym, move);
    int j = 0;
    while (j < rootMoves.count && rootMoves.items[j] != move) ++j;
    if (j == rootMoves.count) return -1;
    solver.extending = true;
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
  solver.state.init();
  solver.solve(goal, reuse);
  if (solver.extending && trail.size)
    reply.reused = __builtin_offsetof(Trail, data) + trail.size;
  return 1;
}
}
