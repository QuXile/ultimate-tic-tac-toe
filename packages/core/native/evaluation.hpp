struct Keys {
  u64 turn[10], cell[81], own[9];
};
static Keys keys[2];

// 每个掩码最多有 13 个位置，每个序号用 4 位保存。
static u64 cells[8192];
static int index9[512];
static int code9(const Local &l) { return index9[l.marks[0]] + 2 * index9[l.marks[1]]; }
static inline int cell(u32 mask, int n) {
  return int(cells[mask] >> (4 * n)) & 15;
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
  for (int i = 1; i < 512; ++i) index9[i] = index9[i >> 1] * 3 + (i & 1);
  for (int mask = 1; mask < 8192; ++mask) {
    u64 row = 0;
    int i = 0;
    for (int bits = mask; bits; bits &= bits - 1) row |= u64(first(bits)) << (4 * i++);
    // 九格内的序号只占低 36 位，高位另存掩码及格数。宫间模拟读取一次即可继续落子。
    if (mask < 512) row |= u64(mask) << 40 | u64(pop(mask)) << 49;
    cells[mask] = row;
  }
  // 保留原来的键序号，缩短表时不改变置换表的冲突和走法次序。
  auto key = [](int slot) {
    u64 x = 8142 + (slot + 1) * 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
  };
  for (int p = 0; p < 2; ++p) {
    const int base = p * (BOARDS + 1 + MOVES + BOARDS);
    for (int i = 0; i < 10; ++i) keys[p].turn[i] = key(base + i);
    for (int i = 0; i < 81; ++i) keys[p].cell[i] = key(base + BOARDS + 1 + i);
    for (int i = 0; i < 9; ++i) keys[p].own[i] = key(base + BOARDS + 1 + MOVES + i);
  }
}

static constexpr int CLAIM = 120;
static constexpr int MAX_LOCAL = 80;
// 标准规则下，送给对手自由选宫的代价高于单个宫内的攻防机会。
static constexpr int standardBonus(bool free, bool attack, bool defend) {
  return (free ? 92 : 0) + (attack ? 24 : defend ? 16 : 0);
}
static constexpr int pointsBonus(bool attack, bool defend) {
  return attack ? 24 : defend ? 10 : 0;
}
static constexpr int LOCAL[] = {0, 32, 7};
static constexpr int MACRO[] = {0, 140, 44};
static constexpr int POINTS[] = {0, 42, 19};

static int lineValue(int x, int o, const int *value) {
  int result = 0, a = 0, b = 0;
  for (int i = 0; i < 8; ++i) {
    const int line = grid.lines[i];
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
static int8_t ceiling[19683][2];
static int16_t big[19683];
static int macroValue(int unavailable, int x, int o) {
  const int blocked = 2 * index9[unavailable];
  return big[blocked - index9[x]] - big[blocked - index9[o]];
}
static auto &corner = grid.weights;
static constexpr int pow3[] = {1, 3, 9, 27, 81, 243, 729, 2187, 6561};
namespace points {
static int8_t scores[19683];
static int16_t values[19683], ceiling[19683][2];
static uint8_t penalty[19683][2];
}
// 每方占 16 位。低 9 位是优先落点，随后 4 位是其数量，再记合法着是否多于一着和能否成线。
static constexpr int MULTIPLE = 1 << 13, MAKES_LINE = 1 << 14;
static u32 options[19683];
static int sampleOption(u32 word, Rng &rng) { return cell(word & 511, rng.sample((word >> 9) & 15)); }

enum SmallUse { ClaimValue, PointValue, Rollout };
static void prepareSmall(SmallUse use) {
  static bool ready[3];
  if (ready[use]) return;
  ready[use] = true;
  for (int x = 0; x < 512; ++x) {
    for (int o = 511 ^ x;; o = (o - 1) & ~x) {
      const int at = index9[x] + 2 * index9[o], empty = 511 ^ (x | o);
      auto &s = table[at];
      s.empty = empty;
      s.win[0] = grid.completions(x) & empty;
      s.win[1] = grid.completions(o) & empty;
      if (use != ClaimValue) points::scores[at] = grid.scores[x] - grid.scores[o];
      if (use == Rollout) {
        u32 word = 0;
        for (int p = 0; p < 2; ++p) {
          const int mask = s.win[p] ? s.win[p] : s.win[p ^ 1] ? s.win[p ^ 1] : empty;
          const int flags = (pop(empty) > 1 ? MULTIPLE : 0) | (s.win[p] ? MAKES_LINE : 0);
          word |= u32(mask | (pop(mask) << 9) | flags) << (16 * p);
        }
        options[at] = word;
      } else if (use == PointValue) {
        points::values[at] = lineValue(x, o, POINTS) + 100 * points::scores[at];
        for (int p = 0; p < 2; ++p) points::penalty[at][p] = pointsBonus(s.win[p ^ 1], s.win[p]);
      } else s.value = lineValue(x, o, LOCAL);
      if (!o) break;
    }
  }
}

// 只用于连线争宫。将空格等概率分给双方，估计填满后宫的归属。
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
template<class Score>
static int overtake(int moves, int difference, const Score &after) {
  if (difference > 0) return 0;
  if (difference < 0) for (int bits = moves; bits; bits &= bits - 1)
    if (after(first(bits)) <= 0) moves ^= bits & -bits;
  return moves;
}

static int leadMoves(const Local &l, int p) {
  const int mine = l.marks[p], other = grid.scores[l.marks[p ^ 1]];
  return overtake(l.wins(p), grid.scores[mine] - other,
    [&](int c) { return grid.scores[mine | (1 << c)] - other; });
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
    if (high == -INF) high = 0;
    if (scoring) points::ceiling[i][p] = high;
    else ceiling[i][p] = high;
  }
}

static void prepareMacro() {
  static bool ready;
  if (ready) return;
  ready = true;
  uint8_t open[512] = {};
  for (int x = 0; x < 512; ++x) for (int i = 0; i < 8; ++i)
    if (!(x & grid.lines[i])) open[x] |= 1 << i;
  // 只存一方的贡献。对这方而言，对方占宫与平局宫都会阻断连线。
  int16_t value[256];
  for (int x = 0; x < 512; ++x) {
    // 表中只累计可成线的贡献。单纯占宫能影响结算时，由调用方另计。
    value[0] = 0;
    for (int i = 0; i < 8; ++i) {
      const int n = pop(x & grid.lines[i]);
      const int bonus = n ? MACRO[3 - n] : 0;
      for (int j = 0; j < (1 << i); ++j) value[(1 << i) + j] = value[j] + bonus;
    }
    for (int o = 511 ^ x;; o = (o - 1) & ~x) {
      big[index9[x] + 2 * index9[o]] = value[open[o]];
      if (!o) break;
    }
  }
}
