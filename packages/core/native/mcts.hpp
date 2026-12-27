static int scoreReward(int result, int player, int margin) {
  const int base = result == 3 ? 15 : result == 1 + player ? 24 : 6;
  const int diff = player ? -margin : margin;
  return ((base + max(-6, min(6, diff))) * 256 + 15) / 30;
}

struct Node {
  int n, value, first;
  short move, count;  // 子节点总数。负值表示已证明的结果。
};
static_assert(sizeof(Node) == SLOT);
static Node *pool;

static bool grow(int count) {
  if (!reserve(count)) return false;
  pool = reinterpret_cast<Node *>(storage);
  return true;
}

// 每 32 个槽用一个位图和一个偏移量。留存的槽按原顺序前移，峰值只多约 1/64。
static int previousEnd;
struct Live {
  u32 bits;
  int start;
  void add(int i) { bits |= 1u << (i & 31); }
  int index(int i) const { return start + pop(bits & ((1u << (i & 31)) - 1)); }
};

static void keepBranch(int id, Live *live) {
  live[id >> 5].add(id);
  Node &p = pool[id];
  if (p.count <= 0) p.first = 0;
  if (p.first < 0) {
    // 暂存块的 n 原为下一个块的下标。取反以便搬移时和普通节点区分。
    for (int i = -p.first; i;) {
      live[i >> 5].add(i);
      int next = pool[i].n;
      pool[i].n = ~next;
      i = next;
    }
  } else if (p.first) {
    for (int i = p.first; i < p.first + p.count; ++i) keepBranch(i, live);
  }
}

static int branch(int id, int m) {
  const Node &p = pool[id];
  if (p.first <= 0 || p.count <= 0 || p.n + !id <= p.count) return -1;
  const int code = Move{m / grid.n, m % grid.n}.pack();
  for (int i = p.first; i < p.first + p.count; ++i) if (pool[i].move == code) return i;
  return -1;
}

static int reroot(int path) {
  const int count = rootMoves.count;
  if (count < 2 || !previousEnd) return 0;
  int id = branch(0, (path & 1023) - 1);
  if (id < 0) return 0;
  id = branch(id, (path >> 10) - 1);
  if (id < 0 || pool[id].count <= 0 || pool[id].first <= 0) return 0;
  // 重新应用当前根的战术筛选与对称剪枝，子节点顺序与新候选一一对应。
  int ids[MOVES], visits = 0;
  bool open = false;
  for (int j = 0; j < count; ++j) {
    int child = branch(id, rootMoves.items[count - 1 - j] & 1023);
    if (child < 0) return 0;
    ids[j] = child;
    visits += pool[child].n;
    open |= pool[child].count > 0;
  }
  const int blocks = (previousEnd + 31) / 32;
  if (!open || visits >= request.work || !grow(previousEnd + (blocks + 1) / 2)) return 0;
  auto *live = reinterpret_cast<Live *>(pool + previousEnd);
  memset(live, 0, blocks * sizeof(Live));
  for (int i = 0; i < count; ++i) keepBranch(ids[i], live);
  int end = 1;
  for (int i = 0; i < blocks; ++i) {
    live[i].start = end;
    end += pop(live[i].bits);
  }
  auto index = [live](int i) { return live[i >> 5].index(i); };
  for (int i = 0; i < blocks; ++i) {
    int dest = live[i].start;
    for (u32 bits = live[i].bits; bits; bits &= bits - 1) {
      Node &p = pool[dest++] = pool[i * 32 + first(bits)];
      if (p.n < 0) p.n = p.n == -1 ? 0 : index(~p.n);
      else if (p.first > 0) p.first = index(p.first);
      else if (p.first < 0) p.first = -index(-p.first);
    }
  }
  // 暂存块可能排在新根的子节点之前，按新根的候选顺序重排这一段。
  Node sorted[MOVES];
  int start = end;
  for (int i = 0; i < count; ++i) {
    const int at = index(ids[i]);
    sorted[i] = pool[at];
    start = min(start, at);
  }
  __builtin_memcpy(pool + start, sorted, count * sizeof(Node));
  pool[0] = {visits, 0, start, 0, (short)count};
  reply.reused = visits;
  return end;
}

static constexpr int FACTORS = 65536, LOGS = 524288;
static struct { double inverse, inverseRoot; } factors[FACTORS];
static double logs[LOGS];
static int prepared = 1;

static void prepare(int visits) {
  const int limit = min(visits, LOGS);
  for (int i = prepared; i < limit; ++i) {
    if (i < FACTORS) factors[i] = {1.0 / i, 1.0 / __builtin_sqrt(double(i))};
    logs[i] = __builtin_sqrt(logarithm(i));
  }
  prepared = limit;
}

template<class State, bool general = false> struct SearchTree {
  State root{};
  Rng rng;
  const int *moves;
  int size = 1, used = 1;
  int recycled = 0;
  int results[4]{};
  u32 plies = 0;

  explicit SearchTree(const Request &r) : rng{r.seed}, moves(rootMoves.items) {
    root.init();
    if (continuation && (used = reroot(continuation))) {
      size = reply.reused + 1;
      return;
    }
    pool[0] = {0, 0, 1, 0, (short)rootMoves.count};
    used = 1 + rootMoves.count;
  }

  // 未展开完时每块暂存三个只访问过一次的子节点。大棋盘也只为实访候选分配空间。
  bool append(int id, int pending, int move, int status, int value) {
    ++size;
    if (!id) {
      pool[1 + pool[0].n] = {1, value, 0, (short)move, (short)status};
      return true;
    }
    const int count = pool[id].count;
    int at = -pool[id].first;
    if (pending > 1) {
      const int offset = (count - pending) % 3;
      if (!offset) {
        int block = recycled;
        if (block) recycled = pool[block].n;
        else {
          if (used >= capacity && !grow(used + 1)) return false;
          block = used++;
        }
        pool[block].n = at;
        pool[id].first = -(at = block);
      }
      const u32 word = move | ((status + 3) << 10) | (u32(value) << 20);
      __builtin_memcpy((char *)&pool[at] + 4 * (offset + 1), &word, 4);
      return true;
    }
    if (used + count > capacity && !grow(used + count)) return false;
    pool[id].first = used;
    used += count;
    pool[used - 1] = {1, value, 0, (short)move, (short)status};
    int i = used - 1;
    for (int k = (count + 1) % 3 + 1; at; k = 3) {
      for (; k; --k) {
        u32 word;
        __builtin_memcpy(&word, (char *)&pool[at] + 4 * k, 4);
        pool[--i] = {1, int(word) >> 20, 0, short(word & 1023), short(int((word >> 10) & 1023) - 3)};
      }
      const int prev = pool[at].n;
      pool[at].n = recycled;
      recycled = at;
      at = prev;
    }
    return true;
  }

  template<bool Solve> static inline int best(const Node &parent, double explore) {
    const double scale = explore * (parent.n < LOGS ? logs[parent.n] : __builtin_sqrt(logarithm(parent.n)));
    double high = general ? -1e9 : -1;
    int pick = -1;
    for (int i = parent.first; i < parent.first + parent.count; ++i) {
      const Node &p = pool[i];
      if (Solve && p.count < 0) continue;
      const int n = p.n;
      const double score = n < FACTORS ? p.value * factors[n].inverse + scale * factors[n].inverseRoot
        : p.value * (1.0 / n) + scale * (1.0 / __builtin_sqrt(double(n)));
      if (score > high) { high = score; pick = i; }
    }
    return pick;
  }

  void prove(const int *trail, int depth, int result) {
    for (int j = depth - 1; j >= 0; --j) {
      Node &p = pool[trail[j]];
      if (result != 1 + (root.side ^ (j & 1))) {
        if (j == depth - 1 && p.n + (j == 0) < p.count) break;
        for (int i = p.first; i < p.first + p.count; ++i) {
          if (pool[i].count >= 0) return;
          if (pool[i].count == -3) result = 3;
        }
      }
      p.count = -result;
    }
  }

  template<bool Solve> bool advance(int iterations, double coefficient) {
    const int visits = pool[0].n + iterations;
    if (prepared < LOGS && visits > prepared) prepare(visits);
    int trail[general ? MOVES + 2 : 83];
    trail[0] = 0;
    double explore = coefficient;
    const bool classic = general && request.classic();
    if (Solve && grid.scoring && !classic) explore *= .65;
    for (int iter = 0; iter < iterations && (!Solve || pool[0].count >= 0); ++iter) {
      int id = 0, depth = 0;
      State s = root;
      if (!Solve && !classic) {
        const double adaptive = __builtin_sqrt(pool[0].n / 16384.0);
        explore = adaptive < .35 ? .35 : adaptive;
        if (explore > coefficient) explore = coefficient;
      }
      int pending;
      for (;;) {
        const Node &p = pool[id];
        pending = p.count - p.n + (id != 0);
        if (pending > 0 || (!Solve && p.count < 0)) break;
        id = best<Solve>(p, State::unit * explore);
        s.play(Move::unpack(pool[id].move));
        trail[++depth] = id;
      }
      int result = -pool[id].count;
      int reward;
      if (Solve || result < 0) {
        const int raw = id ? 0 : moves[pending - 1], pos = raw & 1023;
        const Move m = id ? s.at(pending - 1) : Move{pos / grid.n, pos % grid.n};
        int prior = 0;
        if constexpr (general) {
          result = s.expand(m, prior);
          if (!id && (raw & 1024)) prior = raw >> 11;
        } else result = s.play(m);
        int answers = result ? 0 : s.count(), choices = 0;
        if (!result) result = s.template simulate<Solve>(rng, choices, plies);
        bool proof = Solve ? !choices || (result != 3 && choices == (1 << (result - 1))) : !answers;
        reward = (!Solve || proof) ? (result == 3 ? State::unit / 2 : result == 1 + root.side ? State::unit : 0)
                                  : s.reward(result, root.side);
        const int score = (depth & 1) ? State::unit - reward : reward;
        if (!append(id, pending, m.pack(), proof ? -result : answers, proof ? score : score + prior)) return false;
        if (Solve && proof) prove(trail, depth + 1, result);
        if (!Solve) ++plies;
      } else {
        reward = result == 3 ? State::unit / 2 : result == 1 + root.side ? State::unit : 0;
      }
      if (!Solve) { ++results[result]; plies += depth; }
      pool[0].n++;
      for (int j = 1; j <= depth; ++j) {
        Node &slot = pool[trail[j]];
        slot.n++;
        slot.value += reward;
        reward = State::unit - reward;
      }
    }
    return true;
  }

  void finish(Reply &out, int count) const {
    previousEnd = used;
    out.visits = pool[0].n;
    out.nodes = size;
    out.seed = rng.seed;
    out.proof = max(0, -pool[0].count);
    out.firstWins = results[1];
    out.secondWins = results[2];
    out.draws = results[3];
    out.plies = plies;
    if (request.job == Estimate) return;
    out.count = min(count, out.visits);

    for (int i = 0; i < out.count; ++i) {
      const Node n = pool[pool[0].first + i];
      out.children[i][0] = moves[count - 1 - i] & 1023;
      out.children[i][1] = n.n;
      out.children[i][2] = n.value;
      out.children[i][3] = max(0, -n.count);
    }
  }
};
