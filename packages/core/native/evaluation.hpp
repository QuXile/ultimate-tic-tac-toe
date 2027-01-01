struct Keys {
  u64 turn[BOARDS + 1], cell[MOVES], own[BOARDS];
};
static Keys keys[2];
static u64 claimKey[3];

static uint8_t cells[8192][13];
static inline int cell(u32 mask, int n) {
  return cells[mask][n];
}
static inline int nth(int mask, int rank) {
  if (grid.n <= 13) return cell(mask, rank);
#ifdef __BMI2__
  return first(__builtin_ia32_pdep_si(1u << rank, mask));
#else
  const int low = mask & 8191, count = pop(low);
  const bool high = rank >= count;
  return (high ? 13 : 0) + cell(high ? mask >> 13 : low, high ? rank - count : rank);
#endif
}

static void initialize() {
  for (int mask = 1; mask < 8192; ++mask) {
    int i = 0;
    for (int bits = mask; bits; bits &= bits - 1) cells[mask][i++] = first(bits);
  }
  u64 seed = 8142;
  auto key = [&]() {
    u64 x = seed += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
  };
  for (auto &p : keys) {
    for (auto &k : p.turn) k = key();
    for (auto &k : p.cell) k = key();
    for (auto &k : p.own) k = key();
  }
  for (auto &k : claimKey) k = key();
}

static constexpr int CLAIM = 120;
static constexpr int MAX_LOCAL = 80;
static constexpr int standardBonus(bool free, bool attack, bool defend) {
  return (free ? 20 : 0) + (attack ? 64 : defend ? 20 : 0);
}
static constexpr int pointsBonus(bool attack, bool defend) {
  return attack ? 54 : defend ? 32 : 0;
}
static constexpr int LOCAL[] = {0,32,7,2,1};
static constexpr int MACRO[] = {0,88,14,4,1};
static constexpr int POINTS[] = {0,65,39,23,11};
static constexpr int EARLY_END[] = {0,38,13,5,2};
static const int *weights() { return request.end ? EARLY_END : POINTS; }

static int lineValue(int x, int o, int blocked, const int *value) {
  int result = 0, a = 0, b = 0;
  const int count = value == MACRO ? grid.macroCount : grid.count;
  const int *masks = value == MACRO ? grid.macros : grid.lines;
  for (int i = 0; i < count; ++i) {
    const int line = masks[i];
    if (line & blocked) continue;
    const int mine = line & x, theirs = line & o;
    if (!!mine == !!theirs) continue;
    const int missing = line ^ (mine | theirs), n = pop(missing);
    if (n == 1 && value == LOCAL) (mine ? a : b) |= missing;
    else result += mine ? value[n] : -value[n];
  }
  if (value != LOCAL) return result;
  auto fork = [](int t) { return !t ? 0 : t & (t - 1) ? 56 : 32; };
  return max(-MAX_LOCAL, min(MAX_LOCAL, result + fork(a) - fork(b)));
}

struct Small {
  int16_t empty, win[2];
  int8_t value, lead;
};
static_assert(MAX_LOCAL <= 127 && CLAIM <= 127 && sizeof(Small) == 8);
static Small table[19683];
static int index9[512];
static int code9(const Local &l) { return index9[l.marks[0]] + 2 * index9[l.marks[1]]; }
static int16_t ceiling[2][19683][2];
static int16_t big[512 * 512];
static auto &wins = grid.completions;
static auto &corner = grid.weights;
static constexpr int pow3[] = {1, 3, 9, 27, 81, 243, 729, 2187, 6561};
namespace points {
static int8_t scores[19683];
static int16_t values[19683];
static uint8_t penalty[19683][2];
}
static u32 options[19683];

static void prepareSmall(bool scoring) {
  static bool ready[2];
  if (ready[scoring]) return;
  ready[scoring] = true;
  for (int i = 1; i < 512; ++i) index9[i] = index9[i >> 1] * 3 + (i & 1);
  for (int x = 0; x < 512; ++x) {
    for (int o = 511 ^ x;; o = (o - 1) & ~x) {
      const int at = index9[x] + 2 * index9[o], empty = 511 ^ (x | o);
      auto &s = table[at];
      s.empty = empty;
      s.win[0] = wins[x] & empty;
      s.win[1] = wins[o] & empty;
      if (scoring) {
        const int points = grid.scores[x] - grid.scores[o];
        points::scores[at] = points;
        points::values[at] = lineValue(x, o, 0, EARLY_END) + 100 * points;
        u32 word = 0;
        for (int p = 0; p < 2; ++p) {
          points::penalty[at][p] = pointsBonus(s.win[p ^ 1], s.win[p]);
          const int mask = s.win[p] ? s.win[p] : s.win[p ^ 1] ? s.win[p ^ 1] : empty;
          word |= u32(mask | (pop(mask) << 9) | ((pop(empty) > 1) << 13)) << (16 * p);
        }
        options[at] = word;
      } else s.value = lineValue(x, o, 0, LOCAL);
      if (!o) break;
    }
  }
}

// 只用于连线数领先。将空格等概率分给双方，估计填满后宫的归属。
// 当前归属已经计入大盘，表里只存未来可能追平或反超的修正量。
static void prepareLead() {
  static bool ready;
  if (ready) return;
  ready = true;
  for (int x = 0; x < 512; ++x) for (int o = 511 ^ x;; o = (o - 1) & ~x) {
    const int empty = 511 ^ (x | o);
    auto owner = [](int a, int b) {
      return int(grid.scores[a] > grid.scores[b]) - int(grid.scores[a] < grid.scores[b]);
    };
    int total = 0;
    for (int bits = empty;; bits = (bits - 1) & empty) {
      total += owner(x | bits, o | (empty ^ bits));
      if (!bits) break;
    }
    // 3×3 全部 19683 种宫面上的修正量均在 [-CLAIM, CLAIM]。
    table[index9[x] + 2 * index9[o]].lead = CLAIM * total / (1 << pop(empty)) - CLAIM * owner(x, o);
    if (!o) break;
  }
}

// 成一条线可能仅追平。大盘一手胜必须严格领先。
static int leadMoves(const Local &l, int p) {
  int moves = l.wins(p);
  const int mine = l.marks[p], other = grid.scores[l.marks[p ^ 1]];
  if (grid.scores[mine] > other) return 0;
  if (grid.scores[mine] < other) for (int bits = moves; bits; bits &= bits - 1) {
    const int bit = bits & -bits;
    if (grid.scores[mine | bit] <= other) moves ^= bit;
  }
  return moves;
}

// 只计算不改变宫归属的走法上限。落子后指向对方的宫只会扣分。
static void prepareBounds(bool scoring) {
  static bool ready[2];
  if (ready[scoring]) return;
  ready[scoring] = true;
  for (int i = 0; i < 19683; ++i) for (int p = 0; p < 2; ++p) {
    int high = -INF;
    int bits = table[i].empty;
    if (!scoring) bits &= ~table[i].win[p];
    for (; bits; bits &= bits - 1) {
      const int after = i + (pow3[first(bits)] << p);
      const int v = scoring ? points::values[after] : table[after].value;
      high = max(high, p ? -v : v);
    }
    ceiling[scoring][i][p] = high == -INF ? 0 : high;
  }
}

static void prepareMacro() {
  static bool ready;
  if (ready) return;
  ready = true;
  uint8_t open[512] = {};
  for (int x = 0; x < 512; ++x) for (int i = 0; i < 8; ++i)
    if (!(x & grid.lines[i])) open[x] |= 1 << i;
  // 同一行同时累加双方互换时的分数，只需暂存 256 个值。big 初始为零。
  int16_t value[256];
  for (int x = 0; x < 512; ++x) {
    value[0] = CLAIM * pop(x);
    for (int i = 0; i < 8; ++i) {
      const int n = pop(x & grid.lines[i]);
      const int bonus = n ? MACRO[3 - n] : 0;
      for (int j = 0; j < (1 << i); ++j) value[(1 << i) + j] = value[j] + bonus;
    }
    for (int o = 0; o < 512; ++o) {
      big[x | (o << 9)] += value[open[o]];
      big[o | (x << 9)] -= value[open[o]];
    }
  }
}
