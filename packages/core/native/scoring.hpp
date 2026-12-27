namespace points {
struct Board {
  u64 hash;
  int16_t code[9], open, score, value;
  uint8_t next, side, ply;

  void init() {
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

struct Engine : SearchBase<81> {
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
  int leaf(const Board &s, int lower, int beta) {
    const int b = s.next, code = s.code[b], p = s.side;
    const int base = s.value - values[code], diff = s.score - scores[code];
    const int empty = table[code].empty;
    // 指向已满宫或填满本宫再指回时会立即结算，不能用静态分数剪枝。
    if (!(empty & ~s.open) && empty != (1 << b)) {
      const int upper = (p ? -base : base) + ceiling[1][code][p];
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

  int probe(const Board &s, int m, int d, int alpha, int beta, bool scout) {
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
      return (p ? -t.value : t.value) - penalty[t.code[c]][p];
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

struct State {
  static constexpr int unit = 256;
  int a[9]{}, next, side, margin = 0;

  void init() {
    side = request.side;
    next = request.next;
    for (int i = 0; i < 81; ++i) a[i / 9] += request.marks[i] * pow3[i % 9];
  }

  int count() const { return pop(table[a[next]].empty); }
  Move at(int n) const { return {next, cell(table[a[next]].empty, n)}; }
  int play(Move m) {
    next = m.cell;
    a[m.board] += pow3[next] << side;
    side ^= 1;
    return 0;
  }

  template<bool Solve> int simulate(Rng &rng, int &choices, u32 &steps) {
    for (;;) {
      int code = a[next];
      u32 q = options[code] >> (16 * side);
      if (!q) break;
      if constexpr (Solve) choices |= ((q >> 13) & 1) << side;
      else ++steps;
      const int c = cell(q & 511, rng.sample((q >> 9) & 15));
      a[next] = code + (pow3[c] << side);
      next = c;
      side ^= 1;
    }
    int diff = 0;
    for (int code : a) diff += points::scores[code];
    margin = diff;
    return Turn::scoringResult(diff, side);
  }

  int reward(int result, int player) const {
    return scoreReward(result, player, margin);
  }
};
}
