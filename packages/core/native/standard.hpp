namespace standard {
// 仅用于默认标准规则。宫内使用三进制，满宫和归属宫都从可落子位图移除。
struct Board {
  u64 hash;
  int16_t code[9];
  int16_t own[2], threats[2];
  int16_t open, next, side, ply, local, macro;
  // 末层只需要对方的合法宫、威胁和局面分，直接计算落子方的得分。
  [[gnu::always_inline]] int leaf(int b, int c, bool checkWin) const {
    const int p = side, q = p ^ 1, bit = 1 << b, at = 1 << c;
    const auto &before = table[code[b]];
    const int claim = (before.win[p] & at) ? bit : 0;
    int legal = open, attack = threats[q] & ~bit, defend = threats[p] & ~bit;
    int sum = local - before.value;
    if (claim || before.empty == at) {
      if (checkWin && (grid.completions(own[p]) & claim)) return MATE - ply - 1;
      legal ^= bit;
      if (!legal) return 0;
      sum += macroValue(511 ^ legal, own[0] | (p ? 0 : claim), own[1] | (p ? claim : 0));
    } else {
      const auto &after = table[code[b] + (pow3[c] << p)];
      attack |= !!after.win[q] << b;
      defend |= !!after.win[p] << b;
      sum += macro + after.value;
    }
    const int forced = legal & at;
    if (forced) legal = at;
    if (attack & legal & grid.completions(own[q])) return ply + 2 - MATE;
    return (p ? -sum : sum) - standardBonus(!forced, attack & legal, defend & legal);
  }
  void calc() {
    macro = macroValue(511 & ~open, own[0], own[1]);
  }
  int estimate() const {
    const int legal = next == 9 ? open : 1 << next;
    const int attack = threats[side] & legal;
    if (attack & grid.completions(own[side])) return MATE - ply - 1;
    const int sum = local + macro;
    return (side ? -sum : sum) + standardBonus(next == 9, attack, threats[side ^ 1] & legal);
  }
  void init() {
    prepareSmall(ClaimValue);
    prepareMacro();
    prepareBounds(false);
    *this = {};
    const auto &marks = request.marks;
    const auto &owners = request.owners;
    side = request.side;
    next = request.next;
    ply = request.ply;
    hash = keys[side].turn[next];
    for (int m = 0; m < 81; m++) {
      int v = marks[m];
      code[m / 9] += pow3[m % 9] * v;
      if (v) hash ^= keys[v - 1].cell[m];
    }
    for (int b = 0; b < 9; b++) {
      int v = owners[b];
      const auto &s = table[code[b]];
      if (v) {
        own[v - 1] |= 1 << b;
        hash ^= keys[v - 1].own[b];
      } else if (s.empty) {
        open |= 1 << b;
        local += s.value;
        for (int p = 0; p < 2; p++)
          if (s.win[p]) threats[p] |= 1 << b;
      }
    }
    calc();
  }
};

struct Engine : SearchBase {
  int order(const Board &s, int skip, int *moves, bool root = false) {
    int n = 0;
    const int sym = !root && s.ply < 3 ? fixed(s) : -1;
    const int p = s.side, q = p ^ 1, g1 = grid.completions(s.own[p]), g2 = grid.completions(s.own[q]);
    for (int boards = s.next == 9 ? s.open : 1 << s.next; boards; boards &= boards - 1) {
      int b = first(boards), here = 1 << b;
      const auto &cell = table[s.code[b]];
      int take = cell.win[p], block = cell.win[q];
      for (int cells = cell.empty; cells; cells &= cells - 1) {
        int c = first(cells), bit = 1 << c, m = b * 9 + c;
        if (m == skip || (sym >= 0 && !representative(sym, b, c))) continue;
        int available = (cell.empty == bit || (take & bit)) ? s.open & ~here : s.open;
        int forced = available & bit;
        int danger = (forced ? forced : available) & s.threats[q] & ((block & ~bit) ? -1 : ~here);
        int rank = history[p][m] + corner[c];
        if (m == killer[s.ply]) rank += 700;
        if (take & bit) rank += (g1 & here) ? 30000 : 1600;
        if (block & bit) rank += (g2 & here) ? 3000 : 650;
        if (!forced) rank -= 550;
        if (danger) rank -= (danger & g2) ? 10000 : 1100;
        // 只在需要时选出下一手。同分时保留合法走法的行优先顺序。
        if (root) moves[m] = rank;
        else moves[n++] = rank * 1024 - m;
      }
    }
    return n;
  }
  [[gnu::always_inline]] int probe(const Board &s, int m, int d, int a, int beta, bool scout) {
    const int b = m / 9, c = m % 9, at = 1 << c, bit = 1 << b, p = s.side, q = p ^ 1;
    if (d == 1) {
      visited();
      return s.leaf(b, c, true);
    }
    // 窄窗口触发复查时也计入第二次终局访问。
    auto terminal = [&](int score) {
      visited(1 + (scout && a + 1 < beta && score > a && score < beta));
      return score;
    };
    const auto &before = table[s.code[b]];
    int code = s.code[b] + (pow3[c] << p);
    const auto &after = table[code];
    int claim = before.win[p] & at;
    int closed = claim || !after.empty;
    Board t = s;
    t.ply++;
    t.side = q;
    t.code[b] = code;
    t.local -= before.value;
    t.threats[0] &= ~bit;
    t.threats[1] &= ~bit;
    if (closed) {
      t.open &= ~bit;
      if (claim) {
        if (grid.completions(s.own[p]) & bit) return terminal(MATE - t.ply);
        t.own[p] |= bit;
      }
      if (!t.open) return terminal(0);
      t.calc();
    } else {
      t.local += after.value;
      t.threats[0] |= !!after.win[0] << b;
      t.threats[1] |= !!after.win[1] << b;
    }
    t.next = (t.open & at) ? c : 9;
    if (d > 3) {
      t.hash ^= keys[p].cell[m] ^ keys[p].turn[s.next] ^ keys[q].turn[t.next];
      if (claim) t.hash ^= keys[p].own[b];
    }
    int hi = scout ? min(beta, a + 1) : beta;
    int value = -search(t, d - 1, -hi, -a);
    if (hi < beta && value > a && value < beta) value = -search(t, d - 1, -beta, -a);
    return value;
  }
  int search(const Board &s, int d, int lower, int beta) {
    if (expired() || !visited()) return 0;
    int limit = MATE - s.ply - 1, p = s.side;
    if (limit <= lower) return limit;
    if (-limit >= beta) return -limit;
    if (grid.completions(s.own[p]) & s.threats[p] & (s.next == 9 ? s.open : 1 << s.next)) return limit;
    // 最后两层不排序、不查置换表，仍逐着进行完整深度的 alpha-beta 搜索。
    if (d == 1) {
      int best = -INF;
      for (int boards = s.next == 9 ? s.open : 1 << s.next; boards; boards &= boards - 1) {
        int b = first(boards);
        const int code = s.code[b], q = p ^ 1;
        const auto &before = table[code];
        const int old = s.local + s.macro - before.value;
        int mask = before.empty;
        if (mask & (mask - 1)) {
          const int upper = (p ? -old : old) + ceiling[code][p];
          // 非夺宫着不会为对方增加威胁。另算对方能立即获胜的情况。
          const int floor = upper - standardBonus(true, s.threats[q], true);
          if (floor >= beta && !(s.threats[q] & grid.completions(s.own[q])) && (mask & ~before.win[p])) return floor;
          if (upper <= max(best, lower)) {
            best = max(upper, best);
            mask = before.win[p];
          }
        }
        for (int cells = mask; cells; cells &= cells - 1) {
          if (!visited()) return 0;
          const int v = s.leaf(b, first(cells), false);
          if (v >= beta) return v;
          best = max(v, best);
        }
      }
      return best;
    }
    if (d == 2) {
      int best = -INF;
      for (int boards = s.next == 9 ? s.open : 1 << s.next; boards; boards &= boards - 1) {
        int b = first(boards);
        for (int cells = table[s.code[b]].empty; cells; cells &= cells - 1) {
          int v = probe(s, b * 9 + first(cells), d, max(lower, best), beta, false);
          if (v >= beta || reply.timedOut) return v;
          best = max(v, best);
        }
      }
      return best;
    }
    return searchMoves<81>(*this, s, d, lower, beta);
  }
};

template<bool Lead> struct State {
  static constexpr int unit = Lead ? 256 : 2;
  int reward(int result, int p) const { return result == 3 ? unit / 2 : result == p + 1 ? unit : 0; }
  int a[9]{}, own[2]{}, left = 0, next = 9, side = 0, available = 0;
  void init() {
    side = request.side;
    next = request.next;
    for (int b = 0; b < 9; ++b) {
      if (request.owners[b]) {
        own[request.owners[b] - 1] |= 1 << b;
        if constexpr (!Lead) continue;
      }
      for (int c = 0; c < 9; ++c) a[b] += request.marks[b * 9 + c] * pow3[c];
      left += pop(table[a[b]].empty);
      if (table[a[b]].empty) available |= 1 << b;
    }
  }
  int count() const { return next == 9 ? left : pop(table[a[next]].empty); }
  Move at(int n) const {
    if (next == 9) return freeChoice(a, available, n);
    return {next, cell(table[a[next]].empty, n)};
  }
  int leadMovesAt(int b, int p) const {
    const int code = a[b];
    auto score = [p](int i) { return p ? -points::scores[i] : points::scores[i]; };
    return overtake(table[code].win[p], score(code), [&](int c) { return score(code + (pow3[c] << p)); });
  }
  // 树内落子和树外模拟共用封宫、归属与指引更新。模拟已从采样表取得成线和空格状态。
  [[gnu::always_inline]] static int advance(int *a, int *own, int &side, int &next, int &available, int &left,
                                            int b, int c, int change, int hasMore, u32 *cached = nullptr) {
    const int bit = 1 << b;
    if (!Lead && change) {
      left -= pop(table[a[b]].empty);
      available ^= bit;
    } else {
      a[b] += pow3[c] << side;
      if (cached) cached[b] = options[a[b]];
      --left;
      if (!hasMore) available ^= bit;
    }
    if constexpr (Lead) {
      if (change) {
        const int score = points::scores[a[b]], mine = side ? -score : score;
        if (mine >= 0) own[side ^ 1] &= ~bit;
        change = mine > 0;
      }
    }
    if (change) {
      if (grid.completions(own[side]) & bit) return side + 1;
      own[side] |= bit;
    }
    next = available & (1 << c) ? c : 9;
    side ^= 1;
    return 0;
  }
  int play(Move m) {
    const auto &l = table[a[m.board]];
    const int bit = 1 << m.cell;
    int result = advance(a, own, side, next, available, left, m.board, m.cell, l.win[side] & bit, l.empty ^ bit);
    if constexpr (Lead)
      if (!result && !left) return Turn::scoringResult(pop(own[0]) - pop(own[1]), side);
    return result;
  }
  int expand(Move m, int &prior) { return expandLead(*this, m, prior); }

  // 3×3 同号指引的树外模拟。标准成线即封宫，争宫则保留空格并重新比较连线数。
  // 定向先成线再挡线，自由选宫先制胜再占宫。证明只看双方有无其他合法选择。
  template<bool Solve> int simulate(Rng &rng, int &choices, u32 &steps) {
    // 预先查好各宫的候选。每步只更新落子宫，下个指引宫无需再按局面查表。
    u32 cached[9];
    for (int b = 0; b < 9; ++b) cached[b] = options[a[b]];
    int p = side, target = next, remaining = left, open = available;
    while (remaining) {
      if constexpr (!Solve) ++steps;
      int b = target, c, change, hasMore;
      if (b != 9) {
        const u32 word = cached[b] >> (16 * p);
        change = word & MAKES_LINE;
        hasMore = word & MULTIPLE;
        if constexpr (Solve) choices |= !!hasMore << p;
        c = sampleOption(word, rng);
      } else {
        if constexpr (Solve) choices |= (remaining > 1) << p;
        int take = 0;
        for (int bits = Lead ? open & ~own[p] : open; bits; bits &= bits - 1) {
          const int i = first(bits);
          take |= !!(cached[i] & (u32(MAKES_LINE) << (16 * p))) << i;
        }
        change = take;
        if (take) {
          const int goal = take & grid.completions(own[p]);
          if (goal) take = goal;
          b = cell(take, rng.sample(pop(take)));
          const u32 word = cached[b] >> (16 * p);
          c = sampleOption(word, rng);
        } else {
          const Move m = freeChoice(a, open, rng.sample(remaining));
          b = m.board;
          c = m.cell;
        }
        hasMore = (cached[b] >> (16 * p)) & MULTIPLE;
      }
      if (int result = advance(a, own, p, target, open, remaining, b, c, change, hasMore, cached)) return result;
    }
    if constexpr (!Lead) return 3;
    return Turn::scoringResult(pop(own[0]) - pop(own[1]), p);
  }
};
}
