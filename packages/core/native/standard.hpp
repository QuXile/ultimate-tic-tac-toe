namespace standard {
// 仅用于默认标准规则。宫内使用三进制，双方宏观位图重叠的位置表示平局宫。
struct Board {
  u64 hash;
  int16_t code[9];
  int16_t own[2], threats[2];
  int16_t open, next, side, ply, local, macro;
  int value() const {
    int v = local + macro;
    int legal = next == 9 ? open : 1 << next;
    int attack = legal & threats[side];
    if (attack & wins[own[side]]) return MATE - ply - 1;
    int defend = legal & threats[side ^ 1];
    return (side ? -v : v) + standardBonus(next == 9, attack, defend);
  }
  void calc() {
    int closed = 511 & ~open;
    macro = big[(closed & ~own[1]) | ((closed & ~own[0]) << 9)];
  }
  void init() {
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

struct Engine : SearchBase<81> {
  int order(const Board &s, int skip, int *moves, bool root = false) {
    int n = 0;
    const int sym = !root && s.ply < 3 ? fixed(s) : -1;
    const int p = s.side, q = p ^ 1, g1 = wins[s.own[p]], g2 = wins[s.own[q]];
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
  int probe(const Board &s, int m, int d, int a, int beta, bool scout) {
    const int b = m / 9, c = m % 9, at = 1 << c, bit = 1 << b, p = s.side, q = p ^ 1;
    // 和通用搜索一样，窄窗口触发复查时也计入第二次终局访问。
    auto terminal = [&](int score) {
      visited(1 + (scout && d > 1 && a + 1 < beta && score > a && score < beta));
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
        if (wins[s.own[p]] & bit) return terminal(MATE - t.ply);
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
    if (d == 1) {
      visited();
      return -t.value();
    }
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
    if (wins[s.own[p]] & s.threats[p] & (s.next == 9 ? s.open : 1 << s.next)) return limit;
    // 最后两层不排序、不查置换表，仍逐着进行完整深度的 alpha-beta 搜索。
    if (d == 1) {
      int best = -INF;
      for (int boards = s.next == 9 ? s.open : 1 << s.next; boards; boards &= boards - 1) {
        int b = first(boards);
        const int code = s.code[b], bit = 1 << b, q = p ^ 1;
        const auto &before = table[code];
        const int old = s.local + s.macro - before.value;
        const int theirs = s.threats[q] & ~bit, ours = s.threats[p] & ~bit;
        int mask = before.empty;
        if (mask & (mask - 1)) {
          const int upper = (p ? -old : old) + ceiling[0][code][p];
          // 非夺宫着不会为对方增加威胁。另算对方能立即获胜的情况。
          const int floor = upper - standardBonus(true, s.threats[q], true);
          if (floor >= beta && !(s.threats[q] & wins[s.own[q]]) && (mask & ~before.win[p])) return floor;
          if (upper <= max(best, lower)) {
            best = max(upper, best);
            mask = before.win[p];
          }
        }
        for (int cells = mask; cells; cells &= cells - 1) {
          int c = first(cells), t = 1 << c;
          int v;
          if (before.empty == t || (before.win[p] & t)) {
            v = probe(s, b * 9 + c, 1, lower, beta, false);
          } else {
            if (!visited()) return 0;
            const auto &after = table[code + (pow3[c] << p)];
            const int forced = s.open & t, legal = forced ? forced : s.open;
            const int attack = (theirs | ((!!after.win[q]) << b)) & legal;
            const int defend = (ours | ((!!after.win[p]) << b)) & legal;
            v = (attack & wins[s.own[q]]) ? s.ply + 2 - MATE
                : (p ? -old - after.value : old + after.value) - standardBonus(!forced, attack, defend);
          }
          if (v >= beta || reply.timedOut) return v;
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

struct State {
  static constexpr int unit = 2;
  int reward(int result, int player) const { return result == 3 ? 1 : result == 1 + player ? 2 : 0; }
  int a[9]{}, owns[2]{}, left = 0, next = 9, side = 0;
  void init() {
    side = request.side;
    next = request.next;
    const auto &owners = request.owners;
    const auto &marks = request.marks;
    for (int b = 0; b < 9; b++) {
      if (owners[b]) {
        owns[owners[b] - 1] |= 1 << b;
        continue;
      }
      a[b] = 511;
      for (int c = 0; c < 9; c++) {
        int v = marks[b * 9 + c];
        if (v) a[b] ^= (1 << c) | (1 << (c + 9 * v));
      }
      left += pop(a[b] & 511);
    }
  }
  int count() const { return next == 9 ? left : pop(a[next] & 511); }
  Move at(int n) const {
    int b = next;
    if (b == 9) {
      b = 0;
      while (n >= pop(a[b] & 511)) n -= pop(a[b++] & 511);
    }
    return {b, cell(a[b] & 511, n)};
  }
  inline int play(Move m) {
    int b = m.board, c = m.cell, bit = 1 << c, s = 9 + 9 * side, q = a[b];
    int won = 0;
    if (wins[(q >> s) & 511] & bit) {
      if (wins[owns[side]] & (1 << b)) won = side + 1;
      owns[side] |= 1 << b;
      left -= pop(q & 511);
      a[b] = 0;
    } else {
      a[b] = q ^ bit ^ (bit << s);
      left--;
    }
    next = (a[c] & 511) ? c : 9;
    side ^= 1;
    return won;
  }
  // 定向先成线再挡线，自由选宫先制胜再占宫。证明只看双方有无其他合法选择。
  template<bool Solve> inline int simulate(Rng &rng, int &alternatives, u32 &steps) {
    while (left) {
      if constexpr (!Solve) ++steps;
      int s = 9 + 9 * side, b = next, c, won;
      int q, empty;
      if (b != 9) {
        q = a[b];
        empty = q & 511;
        if constexpr (Solve) alternatives |= !!(empty & (empty - 1)) << side;
        won = wins[(q >> s) & 511] & empty;
        int options = won ? won : (wins[(q >> (27 - s)) & 511] & empty);
        if (!options) options = empty;
        c = cell(options, rng.sample(pop(options)));
      } else {
        if constexpr (Solve) alternatives |= (left > 1) << side;
        int take = 0;
        for (int j = 0; j < 9; j++) take |= !!(wins[(a[j] >> s) & 511] & a[j]) << j;
        if (take) {
          int target = take & wins[owns[side]];
          if (target) take = target;
          b = cell(take, rng.sample(pop(take)));
          q = a[b];
          empty = q & 511;
          won = wins[(q >> s) & 511] & empty;
          c = cell(won, rng.sample(pop(won)));
        } else {
          int rank = rng.sample(left);
          b = 0;
          while (rank >= pop(a[b] & 511)) rank -= pop(a[b++] & 511);
          q = a[b];
          empty = q & 511;
          c = cell(empty, rank);
          won = 0;
        }
      }
      if (won) {
        if (wins[owns[side]] & (1 << b)) return side + 1;
        owns[side] |= 1 << b;
        left -= pop(empty);
        a[b] = 0;
      } else {
        int bit = 1 << c;
        a[b] = q ^ bit ^ (bit << s);
        left--;
      }
      next = (a[c] & 511) ? c : 9;
      side ^= 1;
    }
    return 3;
  }
};
}
