namespace leadCross {
// 宫间连线在整个 9×9 棋盘上计分，宫内线也包含在内。每条线的双方子数各占两位。
struct CrossScore {
  uint8_t codes[81 * 4];
  int8_t delta[2][16], net[2][16];

  int init() {
    auto value = [](int x, int o) { return x && !o ? POINTS[3 - x] : o && !x ? -POINTS[3 - o] : 0; };
    for (int x = 0; x < 3; ++x) for (int o = 0; o + x < 3; ++o) {
      const int code = x + 4 * o, before = value(x, o);
      delta[0][code] = value(x + 1, o) - before;
      delta[1][code] = value(x, o + 1) - before;
      net[0][code] = delta[0][code] + 100 * (x == 2);
      net[1][code] = delta[1][code] - 100 * (o == 2);
    }
    int sum = 0;
    for (int i = 0; i < grid.flat; ++i) {
      int code = 0;
      for (int j = 0; j < 3; ++j) {
        const int mark = request.marks[grid.slots[3 * i + j]];
        code += mark == 2 ? 4 : mark;
      }
      codes[i] = code;
      sum += value(code & 3, code >> 2);
    }
    return sum;
  }

  int swing(int m, int p) const {
    const auto &row = grid.across[m];
    int total = 0;
    for (int i = 0; i < row.size; ++i) total += net[p][codes[row.lines[i]]];
    return total;
  }

  int add(int m, int p, int &diff, bool save) {
    const auto &row = grid.across[m];
    const int step = p ? 4 : 1;
    int value = 0, made = 0;
    for (int i = 0; i < row.size; ++i) {
      auto &code = codes[row.lines[i]];
      value += delta[p][code];
      made += code == 2 * step;
      if (save) code += step;
    }
    diff += p ? -made : made;
    return value;
  }

  void undo(int m, int p) {
    const auto &row = grid.across[m];
    for (int i = 0; i < row.size; ++i) codes[row.lines[i]] -= p ? 4 : 1;
  }
};
static CrossScore cross;
static Local boards[9];

// 连线争宫和宫间连线均可在成线后继续落子，只有填满才封宫。
struct Board : Turn {
  u64 hash;
  int potential, macro, threats[2], goals[2];

  void strategic() {
    const int claimed = own[0] | own[1];
    // 争宫保留已归属宫的落子权，但估算当前大盘连线时仍视为已占位。
    macro = CLAIM * diff + macroValue(claimed | (511 & ~anyOpen()), own[0], own[1]) / 4;
    for (int p = 0; p < 2; ++p) goals[p] = grid.completions(own[p]) & open[p];
  }

  void refresh(int b) {
    const int bit = 1 << b;
    const auto &l = boards[b];
    for (int p = 0; p < 2; ++p) {
      const int moves = grid.lead ? leadMoves(l, p) : l.wins(p);
      threats[p] = (threats[p] & ~bit) | (moves ? bit : 0);
    }
    if (grid.lead) potential += table[code9(l)].lead;
  }

  void init() {
    *this = {};
    if (grid.lead) {
      prepareSmall(ClaimValue);
      prepareLead();
      prepareMacro();
    }
    load(boards);
    hash = keys[side].turn[next];
    for (int b = 0; b < 9; ++b) {
      refresh(b);
      for (int p = 0; p < 2; ++p) {
        if (own[p] & (1 << b)) hash ^= keys[p].own[b];
        for (int v = boards[b].marks[p]; v; v &= v - 1) hash ^= keys[p].cell[b * 9 + first(v)];
      }
    }
    if (grid.lead) strategic();
    else potential = cross.init();
  }

  static int leadValue(int p, int sum, bool free, bool attack, bool defend) {
    return (p ? -sum : sum) + (free ? 15 : 0) + (attack ? 60 : defend ? 20 : 0);
  }

  int estimate() const {
    if (!grid.lead) {
      const int sum = potential + 100 * diff;
      return (side ? -sum : sum) + (next == 9 ? 25 : 0);
    }
    const int mask = legal(), attack = mask & threats[side];
    if (attack & goals[side]) return MATE - ply - 1;
    return leadValue(side, potential + macro, next == 9, attack, mask & threats[side ^ 1]);
  }

  void updateKey(const Board &from, int b, int m) {
    const int p = from.side;
    hash = from.hash ^ keys[p].cell[m] ^ keys[p].turn[from.next] ^ keys[side].turn[next];
    if (own[0] != from.own[0]) hash ^= keys[0].own[b];
    if (own[1] != from.own[1]) hash ^= keys[1].own[b];
  }
};

struct Engine : SearchBase {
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
        const int c = first(cells), bit = 1 << c, m = b * 9 + c;
        if (m == skip) continue;
        const int available = empty == bit ? s.open[q] & ~here : s.open[q];
        const int forced = available & bit;
        int rank = history[p][m] + grid.weights[c];
        // 内层按经过落点的跨宫线估计净收益，根同分次序保持不变。
        if (!root && !grid.lead) {
          const int delta = cross.swing(m, p);
          rank += 64 * (p ? -delta : delta);
        }
        if (m == killer[s.ply]) rank += 700;
        if (take & bit) rank += s.goals[p] & here ? 30000 : 1600;
        if (block & bit) rank += s.goals[q] & here ? 3000 : 650;
        if (!forced && !grid.lead) rank += (p ? -s.diff : s.diff) >= 0 ? 5000 : -5000;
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
    const int b = m / 9, c = m % 9, p = s.side;
    const Local before = boards[b];
    Board t = s;
    auto &l = boards[b];
    const int made = l.put(p, c);
    int result;
    if (grid.lead) {
      ++t.ply;
      result = t.advance<LeadRollout>(l, b, c, made);
    } else {
      t.potential += cross.add(m, p, t.diff, d > 1);
      result = t.advance<Scoring>(l, b, c, made);
    }
    int value;
    if (result) {
      if (result < 0) result = t.settle();
      const int mate = MATE - s.ply - 1;
      value = result == 3 ? 0 : result == p + 1 ? mate : -mate;
      visited();
    } else {
      if (grid.lead) {
        t.potential -= table[code9(before)].lead;
        if (t.anyOpen() != s.anyOpen() || t.own[0] != s.own[0] || t.own[1] != s.own[1]) t.strategic();
      }
      t.refresh(b);
      if (d == 1) {
        value = -t.estimate();
        visited();
      } else {
        if (d > 3) t.updateKey(s, b, m);
        const int hi = scout ? min(a + 1, beta) : beta;
        value = -search(t, d - 1, -hi, -a);
        if (hi < beta && value > a && value < beta) value = -search(t, d - 1, -beta, -a);
      }
    }
    boards[b] = before;
    if (!grid.lead && d > 1) cross.undo(m, p);
    return value;
  }

  // 宫间连线只需更新经过落点的线。指向满宫时按实得分立即结算。
  int crossLeaf(const Board &s, int beta) {
    const int p = s.side, q = p ^ 1, total = s.potential + 100 * s.diff;
    int best = -INF;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits), empty = boards[b].empty();
      for (int cells = empty; cells; cells &= cells - 1) {
        if (!visited()) return 0;
        const int c = first(cells), at = 1 << c, m = b * 9 + c;
        int v;
        if (!(s.open[q] & at) || (empty == at && c == b)) {
          int diff = s.diff;
          cross.add(m, p, diff, false);
          const int result = Turn::scoringResult(diff, q);
          v = result == 3 ? 0 : result == p + 1 ? MATE - s.ply - 1 : s.ply + 1 - MATE;
        } else {
          const int sum = total + cross.swing(m, p);
          v = p ? -sum : sum;
        }
        if (v >= beta) return v;
        best = max(best, v);
      }
    }
    return best;
  }

  // 争宫末层一次编码查完所有普通着，成线或填满时才重算归属与大盘。
  int leadLeaf(const Board &s, int lower, int beta) {
    const int p = s.side, q = p ^ 1;
    int best = -INF;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits), bit = 1 << b;
      const Local &l = boards[b];
      const int code = code9(l), base = s.potential + s.macro - table[code].lead;
      const int empty = table[code].empty, take = table[code].win[p], block = leadMoves(l, q);
      int mask = empty;
      if (empty & (empty - 1)) {
        const int upper = (p ? -base : base) + 2 * CLAIM;
        if (upper <= max(best, lower)) {
          best = max(best, upper);
          mask = take;
        }
      }
      for (int cells = mask; cells; cells &= cells - 1) {
        const int c = first(cells), at = 1 << c;
        int v;
        if (empty == at || (take & at)) {
          v = probe(s, b * 9 + c, 1, best, beta, false);
        } else {
          if (!visited()) return 0;
          Local next = l;
          next.marks[p] |= at;
          const int forced = s.open[q] & at, moves = forced ? forced : s.open[q];
          const int sum = base + table[code + (pow3[c] << p)].lead;
          const int attack = s.threats[q] & moves & ((block & ~at) ? -1 : ~bit);
          const bool defend = (s.threats[p] & moves & ~bit) || ((moves & bit) && leadMoves(next, p));
          v = attack & s.goals[q] ? s.ply + 2 - MATE : -Board::leadValue(q, sum, !forced, attack, defend);
        }
        if (v >= beta || reply.timedOut) return v;
        best = max(best, v);
      }
    }
    return best;
  }

  int search(const Board &s, int d, int lower, int beta) {
    if (expired(s.next == 9 ? 9 : 1) || !visited()) return 0;
    const int limit = MATE - s.ply - 1;
    if (limit <= lower) return limit;
    if (-limit >= beta) return -limit;
    if (s.goals[s.side] & s.threats[s.side] & s.legal()) return limit;
    if (d > 2) return searchMoves<81>(*this, s, d, lower, beta);
    if (d == 1) return grid.lead ? leadLeaf(s, lower, beta) : crossLeaf(s, beta);
    int best = -INF;
    for (int bits = s.legal(); bits; bits &= bits - 1) {
      const int b = first(bits);
      for (int free = boards[b].empty(); free; free &= free - 1) {
        const int v = probe(s, b * 9 + first(free), d, max(lower, best), beta, false);
        if (v >= beta || reply.timedOut) return v;
        best = max(best, v);
      }
    }
    return best;
  }
};
}
