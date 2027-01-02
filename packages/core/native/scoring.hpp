namespace points {
struct Board {
  u64 hash;
  int16_t code[9], open, score, value;
  uint8_t next, side, ply;

  int estimate() const {
    const int bonus = next == 9 ? 25 : penalty[code[next]][side ^ 1];
    return (side ? -value : value) + bonus;
  }
  void init() {
    prepareSmall(PointValue);
    prepareBounds(true);
    *this = {};
    const auto &marks = request.marks;
    next = request.next;
    side = request.side;
    ply = request.ply;
    open = 511;
    hash = keys[side].turn[next];
    for (int b = 0; b < 9; b++) {
      int encoded = 0;
      for (int c = 0; c < 9; c++) {
        int m = 9 * b + c, v = marks[m];
        encoded += pow3[c] * v;
        if (v) hash ^= keys[v - 1].cell[m];
      }
      set(b, encoded);
    }
  }
  void set(int b, int after) {
    const int before = code[b], bit = 1 << b;
    score += scores[after] - scores[before];
    value += values[after] - values[before];
    code[b] = after;
    if (!table[after].empty) open &= ~bit;
  }
  int finish(int diff) const {
    const int result = Turn::scoringResult(diff, side ^ 1);
    return result == 3 ? 0 : result == side + 1 ? MATE - ply - 1 : ply + 1 - MATE;
  }
};

struct Engine : SearchBase {
  int order(const Board &s, int skip, int *out, bool root = false) {
    int n = 0, p = s.side, q = p ^ 1;
    const int sym = !root && s.ply < 3 ? fixed(s) : -1;
    for (int boards = s.next == 9 ? s.open : 1 << s.next; boards; boards &= boards - 1) {
      const int b = first(boards);
      const auto &here = table[s.code[b]];
      const int block = here.win[q], take = here.win[p];
      for (int cells = here.empty; cells; cells &= cells - 1) {
        int c = first(cells), bit = 1 << c, m = b * 9 + c;
        if (m == skip || (sym >= 0 && !representative(sym, b, c))) continue;
        const int delta = root ? 0 : values[s.code[b] + (pow3[c] << p)] - values[s.code[b]];
        int rank = history[p][m] + 12 * (p ? -delta : delta) + corner[c];
        if (m == killer[s.ply]) rank += 700;
        if (take & bit) rank += 1600;
        if (block & bit) rank += 650;
        if (!(s.open & bit) || (b == c && here.empty == bit))
          rank += (p ? -s.score : s.score) >= 0 ? 5000 : -5000;
        else if (b == c ? (block & ~bit) : table[s.code[c]].win[q]) rank -= 1100;
        if (root) out[m] = rank;
        else out[n++] = rank * 1024 - m;
      }
    }
    return n;
  }

  // 最后一层只需读取改变的宫与指向宫，无需复制棋盘或更新哈希。
  [[gnu::always_inline]] int leaf(const Board &s, int lower, int beta) {
    const int b = s.next, code = s.code[b], p = s.side;
    const int base = s.value - values[code], diff = s.score - scores[code];
    const int empty = table[code].empty;
    // 指向已满宫或填满本宫再指回时会立即结算，不能用静态分数剪枝。
    if (!(empty & ~s.open) && empty != (1 << b)) {
      const int upper = (p ? -base : base) + ceiling[code][p];
      if (upper <= lower) return upper;
      const int floor = upper - pointsBonus(true, true);
      if (floor >= beta) return floor;
    }
    int best = -INF;
    for (int cells = empty; cells; cells &= cells - 1) {
      int c = first(cells), bit = 1 << c, after = code + (pow3[c] << p);
      int v;
      if (!(s.open & bit) || (b == c && empty == bit)) v = s.finish(diff + scores[after]);
      else {
        const int value = base + values[after];
        v = (p ? -value : value) - penalty[b == c ? after : s.code[c]][p];
      }
      if (!visited()) return 0;
      if (v >= beta) return v;
      best = max(v, best);
    }
    return best;
  }

  [[gnu::always_inline]] int probe(const Board &s, int m, int d, int alpha, int beta, bool scout) {
    int b = m / 9, c = m % 9, p = s.side;
    Board t = s;
    t.set(b, s.code[b] + (pow3[c] << p));
    if (!(t.open & (1 << c))) {
      const int score = s.finish(t.score);
      visited(1 + (scout && d > 1 && alpha + 1 < beta && score > alpha && score < beta));
      return score;
    }
    t.next = c;
    t.side ^= 1;
    t.ply++;
    if (d == 1) {
      visited();
      return -t.estimate();
    }
    if (d == 2) {
      if (!visited()) return 0;
      return -leaf(t, -beta, -alpha);
    }
    if (d > 3) t.hash ^= keys[p].cell[m] ^ keys[p].turn[s.next] ^ keys[p ^ 1].turn[c];
    const int hi = scout ? min(beta, alpha + 1) : beta;
    int v = -search(t, d - 1, -hi, -alpha);
    if (hi < beta && v > alpha && v < beta) v = -search(t, d - 1, -beta, -alpha);
    return v;
  }

  int search(const Board &s, int d, int lower, int beta) {
    if (expired() || !visited()) return 0;
    const int limit = MATE - s.ply - 1;
    if (limit <= lower) return limit;
    if (-limit >= beta) return -limit;
    if (d == 2) {
      int best = -INF;
      for (int cells = table[s.code[s.next]].empty; cells; cells &= cells - 1) {
        int v = probe(s, s.next * 9 + first(cells), d, max(lower, best), beta, false);
        if (v >= beta || reply.timedOut) return v;
        best = max(best, v);
      }
      return best;
    }
    return searchMoves<9>(*this, s, d, lower, beta);
  }
};

// 宫间计分的默认模拟在空格中均匀采样，指向满宫即结束。与宫内计分一样，
// 树中只更新落点和指引，叶子在模拟结束时一次结算，不保存整棵树的棋盘。
struct CrossState {
  static constexpr int unit = 256;
  Local boards[9]{};
  u64 empty[9];
  int next, side, margin = 0;
  void init() {
    side = request.side;
    next = request.next;
    for (int i = 0; i < 9; ++i) {
      boards[i].load(i);
      empty[i] = cells[boards[i].empty()];
    }
  }
  int count() const { return empty[next] >> 49; }
  Move at(int n) const { return {next, int(empty[next] >> (4 * n)) & 15}; }
  int play(Move m) {
    const int bit = 1 << m.cell;
    boards[m.board].marks[side] |= bit;
    empty[m.board] = cells[((empty[m.board] >> 40) & 511) ^ bit];
    next = m.cell;
    side ^= 1;
    return 0;
  }

  template<bool Solve> int simulate(Rng &rng, int &choices, u32 &steps) {
    while (int n = count()) {
      if constexpr (Solve) choices |= (n > 1) << side;
      else ++steps;
      play(at(rng.sample(n)));
    }
    margin = crossPoints(boards, 0) - crossPoints(boards, 1);
    return Turn::scoringResult(margin, side);
  }

  int reward(int result, int player) const {
    return scoreReward(result, player, margin);
  }
};

struct State {
  static constexpr int unit = 256;
  u64 a[9]{};
  int next, side, margin = 0;
  // 高位保存三进制编码，低位同时保存双方的采样候选。
  static u64 pack(int code) { return u64(options[code]) | (u64(code) << 32); }

  void init() {
    side = request.side;
    next = request.next;
    for (int b = 0; b < 9; ++b) {
      int code = 0;
      for (int c = 0; c < 9; ++c) code += request.marks[9 * b + c] * pow3[c];
      a[b] = pack(code);
    }
  }

  int count() const { return pop(table[a[next] >> 32].empty); }
  Move at(int n) const { return {next, cell(table[a[next] >> 32].empty, n)}; }
  int play(Move m) {
    next = m.cell;
    a[m.board] = pack((a[m.board] >> 32) + (pow3[next] << side));
    side ^= 1;
    return 0;
  }

  template<bool Solve> int simulate(Rng &rng, int &choices, u32 &steps) {
    auto move = [&](int p) {
      const u64 code = a[next];
      const u32 q = u32(code) >> (16 * p);
      if (!q) return false;
      if constexpr (Solve) choices |= !!(q & MULTIPLE) << p;
      else ++steps;
      const int c = sampleOption(q, rng);
      a[next] = pack((code >> 32) + (pow3[c] << p));
      next = c;
      return true;
    };
    // 成对模拟，固定每步读取哪半个字。停在满宫的一方参与用子数裁决。
    if (!side || move(1)) {
      side = 0;
      while (move(0)) {
        if (!move(1)) { side = 1; break; }
      }
    }
    int diff = 0;
    for (u64 code : a) diff += points::scores[code >> 32];
    margin = diff;
    return Turn::scoringResult(diff, side);
  }

  int reward(int result, int player) const {
    return scoreReward(result, player, margin);
  }
};
}
