namespace general {
// 对同一宫的两方位图做定长缓存，避免把 4×4、5×5 的所有三进制排列展开。
struct LocalValue {
  u64 key;
  int score;
};
static LocalValue values[65536];
static u64 prefix;

static int localValue(const Local &l) {
  const u32 x = l.marks[0], o = l.marks[1];
  if (!grid.scoring && grid.small()) {
    const auto &s = table[code9(l)];
    return grid.lead ? s.lead : s.value;
  }
  const u64 key = prefix | (u64(x) << 25) | o;
  auto &hit = values[((x * 0x9e3779b9u) ^ (o * 0x85ebca6bu)) >> 16];
  if (hit.key != key) {
    hit.key = key;
    hit.score = lineValue(x, o, 0, grid.scoring ? weights() : LOCAL);
    if (grid.profile == ExclusivePlay) {
      const int a = grid.points(x), b = grid.points(o);
      if (a || b) {
        // 独占后，剩余空格既是得分机会，也是对手把本方送回来消耗手数的机会。
        const int potential = grid.points(grid.full ^ (a ? o : x)) - (a ? a : b);
        hit.score = hit.score / 2 + (a ? 1 : -1) * (50 * potential - 77 * pop(l.empty()));
      } else hit.score = lineValue(x, o, 0, EARLY_END);
    }
  }
  return hit.score;
}

// 每条跨宫线用三个三位计数记录双方棋子与不可用空格。增量只看经过落点的线。
struct CrossScore {
  int16_t codes[MOVES * 4];
  int8_t delta[3][6 * 64];

  int init(int open) {
    const int *w = weights();
    auto value = [&](int x, int o) { return x && !o ? w[grid.crossK - x] : o && !x ? -w[grid.crossK - o] : 0; };
    for (int x = 0; x < grid.crossK; ++x) for (int o = 0; o + x < grid.crossK; ++o) {
      const int code = x + 8 * o, before = value(x, o);
      delta[0][code] = value(x + 1, o) - before;
      delta[1][code] = value(x, o + 1) - before;
      delta[2][code] = -before;
    }
    int sum = 0;
    for (int i = 0; i < grid.flat; ++i) {
      if (grid.combined && !grid.spans[i]) { codes[i] = 64; continue; }
      int code = 0;
      for (int j = 0; j < grid.crossK; ++j) {
        const int m = grid.slots[grid.crossK * i + j], mark = request.marks[m];
        code += mark ? mark == 1 ? 1 : 8 : (open & (1 << (m / grid.n))) ? 0 : 64;
      }
      codes[i] = code;
      if (code < 64) sum += value(code & 7, code >> 3);
    }
    return sum;
  }

  int add(int m, int p, int &diff, bool save) {
    const auto &row = grid.across[m];
    const int step = 1 << (3 * p), goal = (grid.crossK - 1) * step;
    int value = 0, made = 0;
    for (int i = 0; i < row.size; ++i) {
      auto &code = codes[row.lines[i]];
      value += delta[p][code];
      made += code == goal;
      if (save) code += step;
    }
    diff += p ? -made : made;
    return value;
  }

  void undo(int m, int p) {
    const auto &row = grid.across[m];
    for (int i = 0; i < row.size; ++i) codes[row.lines[i]] -= 1 << (3 * p);
  }

  int exclude(int b, int cells, bool undo) {
    int sum = 0;
    for (; cells; cells &= cells - 1) {
      const auto &row = grid.across[b * grid.n + first(cells)];
      for (int i = 0; i < row.size; ++i) {
        auto &code = codes[row.lines[i]];
        if (undo) code -= 64;
        else {
          sum += delta[2][code];
          code += 64;
        }
      }
    }
    return sum;
  }
};
static CrossScore cross;

static Local boards[BOARDS];
static int localScores[BOARDS];

struct Board : Turn {
  u64 hash;
  int localSum, crossSum, macro, threats[2], goals[2];

  void strategic() {
    const int claimed = own[0] | own[1];
    if (!grid.combined) macro = CLAIM * diff;
    if (!grid.combined && !request.target) macro += lineValue(own[0], own[1], ~(anyOpen() | claimed), MACRO);
    if (grid.lead) {
      for (int p = 0; p < 2; ++p) goals[p] = grid.winning(own[p]) & open[p];
      return;
    }
    // 可夺回的宫不能只凭一条成线威胁断言胜负。
    if (request.owner != First) return;
    const int free = anyOpen() & ~claimed;
    for (int p = 0; p < 2; ++p) {
      goals[p] = request.target && pop(own[p]) + 1 == request.target ? free : 0;
      if (request.macroWin) goals[p] |= grid.macroWinning(own[p]) & free;
    }
  }

  void refresh(int b) {
    const int bit = 1 << b;
    const Local &l = boards[b];
    localScores[b] = 0;
    threats[0] &= ~bit;
    threats[1] &= ~bit;
    const int claimed = (own[0] | own[1]) & bit;
    if (!(anyOpen() & bit) || (claimed && request.owner == First && !grid.combined)) return;
    for (int p = 0; p < 2; ++p) {
      if ((open[p] & bit) && (grid.lead ? leadMoves(l, p) : l.wins(p))) threats[p] |= bit;
    }
    if (!grid.scoring || !request.crossK) localSum += (localScores[b] = localValue(l));
  }

  void init() {
    *this = {};
    load(boards);
    const int id = grid.cols | (grid.rows << 3) | (grid.k << 6) | (int(grid.scoring) << 9) |
      (request.end << 10) | ((grid.profile == ExclusivePlay) << 11);
    prefix = u64(id) << 50;
    hash = keys[side].turn[next] ^ claimKey[last + 1];
    for (int b = 0; b < grid.n; ++b) {
      refresh(b);
      for (int p = 0; p < 2; ++p) {
        if (own[p] & (1 << b)) hash ^= keys[p].own[b];
        for (int v = boards[b].marks[p]; v; v &= v - 1) hash ^= keys[p].cell[b * grid.n + first(v)];
      }
    }
    if (request.crossK) crossSum = cross.init(anyOpen());
    if (!grid.scoring) strategic();
  }

  static int evaluate(int p, int sum, bool free, bool attack, bool defend, bool score) {
    const int bonus = score ? (free ? 25 : 0) + (request.end ? pointsBonus(attack, defend) : 0)
                            : standardBonus(free, attack, defend);
    return (p ? -sum : sum) + bonus;
  }

  int claimCost() const {
    if (request.owner != First || !request.both(OwnStuck)) return 0;
    const int claimed = own[0] | own[1];
    return 45 * (pop(claimed & open[0]) - pop(claimed & open[1]));
  }

  int value() const {
    const int mask = legal(), attack = mask & threats[side];
    if (attack & goals[side]) return MATE - ply - 1;
    if (grid.combined) {
      const auto &r = request;
      const int primary = r.ranking & 15;
      const bool contest = r.macroWin || r.target;
      const bool points = r.goalScore || primary == Score;
      const bool across = r.goalCross || primary == Spanning;
      // 占宫即胜的玩法中，终局分差只用于打破平局，不能盖过大盘威胁。
      const int unit = contest && !r.goalScore ? 15 : 100;
      const int scale = max(1, max(r.localWeight, r.crossWeight));
      int v = localSum;
      if (contest || primary == Territory) v += CLAIM * comparison(Territory);
      if (r.macroWin || primary == Macro || (points && r.macroWeight))
        v += lineValue(own[0], own[1], ~(anyOpen() | own[0] | own[1]), MACRO);
      if (points) v += unit * comparison(Score) / scale;
      if (r.goalLocal || primary == Lines) v += (r.goalLocal ? 100 : unit) * comparison(Lines);
      if (across) v += (r.goalCross ? 100 : unit) * comparison(Spanning);
      if (primary == Macro) v += 200 * comparison(Macro);
      if (r.crossK && (across || (points && r.crossWeight))) {
        const int weight = across ? scale : r.crossWeight;
        v += crossSum * weight / (scale * (contest && !r.goalScore && !r.goalCross ? 16 : 1));
      }
      return evaluate(side, min(500000, max(-500000, v)), next == grid.n, attack, mask & threats[side ^ 1], false);
    }
    const int sum = localSum + (grid.scoring ? 100 * diff + crossSum : macro - claimCost());
    return evaluate(side, sum, next == grid.n, attack, mask & threats[side ^ 1], grid.scoring);
  }

  void updateKey(const Board &from, int b, int m) {
    const int p = from.side;
    hash = from.hash ^ keys[p].cell[m] ^ keys[p].turn[from.next] ^ keys[side].turn[next];
    if (own[0] != from.own[0]) hash ^= keys[0].own[b];
    if (own[1] != from.own[1]) hash ^= keys[1].own[b];
    if (last != from.last) hash ^= claimKey[last + 1] ^ claimKey[from.last + 1];
  }
};

struct Engine : SearchBase<MOVES> {
  // 已有 p 手时至多剩 MOVES - p 个候选，每项低 10 位保存走法的相反数。
  int pending[MOVES * (MOVES + 1) / 2];
  Board frames[MOVES + 1];

  static int directDepth() {
    if (grid.n <= 9) return 2;
    if (grid.scoring) return request.crossK && grid.k == 2 ? 1 : 2;
    return request.owner == First ? 2 : 1;
  }

  int order(const Board &s, int skip, int *out, bool root = false) {
    int n = 0;
    const int p = s.side, q = p ^ 1;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits), here = 1 << b;
      const auto &l = boards[b];
      const int take = s.threats[p] & here ? l.wins(p) : 0;
      const int block = s.threats[q] & here ? l.wins(q) : 0;
      const int empty = l.empty();
      for (int cells = empty; cells; cells &= cells - 1) {
        const int c = first(cells), bit = 1 << c, m = b * grid.n + c;
        if (m == skip) continue;
        const int available = empty == bit || (request.ban[q] == Line && (take & bit))
          ? s.open[q] & ~here : s.open[q];
        const int forced = available & (1 << request.routes[c]);
        int rank = history[p][m] + grid.weights[c];
        // 内层按经过落点的跨宫线估计净收益，根同分次序保持不变。
        if (!root && (grid.scoring && request.crossK) && grid.k > 2) {
          int diff = s.diff;
          const int extra = cross.add(m, p, diff, false);
          const int delta = extra + 100 * (diff - s.diff);
          rank += 64 * (p ? -delta : delta);
        }
        if (m == killer[s.ply]) rank += 700;
        if (take & bit) rank += s.goals[p] & here ? 30000 : 1600;
        if (block & bit) rank += s.goals[q] & here ? 3000 : 650;
        if (!forced && request.end) rank += (p ? -s.diff : s.diff) >= 0 ? 5000 : -5000;
        else {
          if (!forced) rank -= 550;
          const int danger = (forced ? forced : available) & s.threats[q] & ((block & ~bit) ? -1 : ~here);
          if (danger) rank -= (danger & s.goals[q]) ? 10000 : 1100;
        }
        if (root) out[m] = rank;
        else out[n++] = rank * 1024 - m;
      }
    }
    return n;
  }

  int probe(const Board &s, int m, int d, int a, int beta, bool scout) {
    const int b = m / grid.n, c = m % grid.n, p = s.side;
    const Local before = boards[b];
    const int old = localScores[b];
    Board &t = frames[s.ply + 1];
    t = s;
    auto &l = boards[b];
    const int made = l.put(p, c);
    const bool track = request.crossK && (d > 1 || !request.both(Never));
    int gain = 0;
    if (request.crossK) {
      t.crossSum += cross.add(m, p, gain, track);
      if (grid.scoring) t.diff += gain;
    }
    int result = t.advance(l, b, c, made, abs(gain));
    const int closed = track && !result && t.anyOpen() != s.anyOpen() ? l.empty() : 0;
    if (closed) t.crossSum += cross.exclude(b, closed, false);
    int value;
    if (result) {
      if (result < 0) result = t.settle();
      const int mate = MATE - s.ply - 1;
      value = result == 3 ? 0 : result == p + 1 ? mate : -mate;
      visited();
    } else {
      t.localSum -= old;
      t.refresh(b);
      if (!grid.scoring && (t.anyOpen() != s.anyOpen() || t.own[0] != s.own[0] || t.own[1] != s.own[1])) t.strategic();
      if (d == 1) {
        value = -t.value();
        visited();
      } else {
        if (d > 1 + directDepth()) t.updateKey(s, b, m);
        const int hi = scout ? min(a + 1, beta) : beta;
        value = -search(t, d - 1, -hi, -a);
        if (hi < beta && value > a && value < beta) value = -search(t, d - 1, -beta, -a);
      }
    }
    boards[b] = before;
    localScores[b] = old;
    if (track) {
      cross.undo(m, p);
      if (closed) cross.exclude(b, closed, true);
    }
    return value;
  }

  // 末层直接计算本宫和下一手威胁。涉及权限或归属变化时仍走完整规则。
  template<bool Score>
  int leaf(const Board &s, int lower, int beta) {
    const int p = s.side, q = p ^ 1;
    const int nextOpen = s.open[q];
    auto dependsOnSpace = [](int v) { return v == OwnStuck || v == AnyStuck || v == BothStuck; };
    const bool checkSpace = !Score && (dependsOnSpace(request.ban[0]) || dependsOnSpace(request.ban[1]));
    const int total = s.localSum + (Score ? s.crossSum : s.macro - s.claimCost());
    int best = -INF;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits), bit = 1 << b;
      const int base = total - localScores[b];
      const Local &l = boards[b];
      const bool settled = !Score && request.owner == First && ((s.own[0] | s.own[1]) & bit);
      const int empty = l.empty(), take = l.wins(p), block = grid.lead ? leadMoves(l, q) : l.wins(q);
      int mask = empty;
      if (!Score && !checkSpace && !request.end && nextOpen && (empty & (empty - 1))) {
        const int limit = settled ? 0 : grid.lead ? 2 * CLAIM : grid.small() ? ceiling[0][code9(l)][p] : MAX_LOCAL;
        const int upper = (p ? -base : base) + limit;
        if (upper <= max(best, lower)) {
          best = max(best, upper);
          mask = take;
        }
      }
      for (int cells = mask; cells; cells &= cells - 1) {
        const int c = first(cells), at = 1 << c, m = b * grid.n + c;
        Local next = l;
        next.marks[p] |= at;
        int v;
        if ((!Score && empty == at) || ((take & at) && (!Score || grid.profile == ExclusivePlay)) ||
            (checkSpace && s.restricted(next, bit, 0))) {
          v = probe(s, m, 1, best, beta, false);
        } else {
          if (!visited()) return 0;
          const int open = Score && empty == at ? nextOpen & ~bit : nextOpen;
          const int forced = open & (1 << request.routes[c]), moves = forced ? forced : open;
          int sum = base, diff = s.diff;
          if (Score && request.crossK) sum += cross.add(m, p, diff, false);
          else {
            if (!settled && (!Score || empty != at)) sum += localValue(next);
            if (Score && (take & at)) diff += (p ? -1 : 1) * grid.made(next.marks[p], c);
          }
          if (!forced && (request.end || !open)) {
            const int result = Score ? Turn::scoringResult(diff, q) : s.settle();
            v = result == 3 ? 0 : result == p + 1 ? MATE - s.ply - 1 : s.ply + 1 - MATE;
          } else {
            const int attack = s.threats[q] & moves & ((block & ~at) ? -1 : ~bit);
            const bool defend = (s.threats[p] & moves & ~bit) ||
              (!settled && (moves & bit) && (grid.lead ? leadMoves(next, p) : grid.winning(next.marks[p]) & (empty ^ at)));
            if (Score) sum += 100 * diff;
            v = !Score && (attack & s.goals[q]) ? s.ply + 2 - MATE
                : -Board::evaluate(q, sum, !forced, attack, defend, Score);
          }
        }
        if (v >= beta || reply.timedOut) return v;
        best = max(best, v);
      }
    }
    return best;
  }

  int search(const Board &s, int d, int lower, int beta) {
    if (expired(s.next == grid.n ? grid.n : 1) || !visited()) return 0;
    const int limit = MATE - s.ply - 1;
    if (limit <= lower) return limit;
    if (-limit >= beta) return -limit;
    if (s.goals[s.side] & s.threats[s.side] & s.legal()) return limit;
    if (d > directDepth()) return searchMoves<MOVES>(*this, s, d, lower, beta);
    if (d == 1 && !grid.combined) {
      if (grid.scoring && (request.both(Never) || grid.profile == ExclusivePlay)) return leaf<true>(s, lower, beta);
      if (!grid.scoring) return leaf<false>(s, lower, beta);
    }
    int best = -INF;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits);
      for (int free = boards[b].empty(); free; free &= free - 1) {
        const int v = probe(s, b * grid.n + first(free), d, max(lower, best), beta, false);
        if (v >= beta || reply.timedOut) return v;
        best = max(best, v);
      }
    }
    return best;
  }
};
}
