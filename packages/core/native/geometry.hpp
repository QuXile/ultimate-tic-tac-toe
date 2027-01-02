// 棋盘、单宫与跨宫共用同一种有序枚举，顺序也用于模型图和棋盘画线。
template<class F> static int linesOf(int width, int height, int k, F write) {
  constexpr int dirs[][2] = {{0, 1}, {1, 0}, {1, 1}, {1, -1}};
  int count = 0;
  for (int r = 0; r < height; ++r) for (int c = 0; c < width; ++c) for (auto &d : dirs) {
    const int y = r + (k - 1) * d[0], x = c + (k - 1) * d[1];
    if (y < height && unsigned(x) < unsigned(width))
      write(count++, r * width + c, d[0] * width + d[1]);
  }
  return count;
}

static int cellOf(int cols, int rows, int at) {
  const int y = at / (cols * cols), x = at % (cols * cols);
  return (y / rows * cols + x / cols) * cols * rows + y % rows * cols + x % cols;
}

static int transform(int cols, int rows, int t, int i) {
  int r = i / cols, c = i % cols;
  if (t >= 4) {
    r = i % cols; c = i / cols;
    if (t & 1) t ^= 2;
  }
  return ((t & 1) ? rows - 1 - r : r) * cols + ((t & 2) ? cols - 1 - c : c);
}

struct Through {
  int size, masks[20];
};
struct Cross {
  int size, lines[20];
};

// 大宫按 13 位拆分。连三及以上最多 48 条线，用一个机器字合并两半的结果。
struct Half {
  u64 complete, oneShort;
};
// 正式落子只检查经过该格的线。密集查表留给会重用同一尺寸数万次的搜索。
#ifdef UTTT_RULES_ONLY
static constexpr bool indexed = false;
#else
static constexpr bool indexed = true;
#endif

struct Geometry {
  int cols, rows, k, n, full, count, flat, leftColumn;
  int lines[72], slots[MOVES * 4 * 5];
  int macroK, macroCount, macros[72], crossK;
  bool spans[MOVES * 4], scoring, combined, lead;
  RuleProfile profile;
  int sym[8][BOARDS], transforms;
  Through through[BOARDS];
  Cross across[MOVES];
  inline static int spread[512];
  // 搜索一次只使用一种尺寸。小宫直接按占位查表，大宫复用这块空间保存分段的线集合。
  union Index {
    struct { uint16_t open[65536], completions[65536]; } dense;
    struct { Half low[8192], high[4096]; int cover[6][256]; } split;
  };
  inline static Index index;
  inline static uint8_t scores[65536];
  int weights[BOARDS], neighbors[BOARDS];

  int completions(int mark) const { return index.dense.completions[mark]; }
  bool small() const { return n == 9 && k == 3; }

  void configure() {
    if (cols != request.cols || rows != request.rows || k != request.k) load();
    const auto &r = request;
    profile = r.profile();
    scoring = profile == PointsPlay || profile == CrossPlay || profile == ExclusivePlay;
    combined = profile == CombinedPlay;
    lead = r.lineLead(profile);
    if (macroK != r.macroK) {
      macroK = r.macroK;
      macroCount = linesOf(cols, rows, macroK, [&](int i, int at, int step) {
        int mask = 0;
        for (int j = 0; j < macroK; ++j, at += step) mask |= 1 << at;
        macros[i] = mask;
      });
    }
    if (!r.crossK || crossK == r.crossK) return;
    crossK = r.crossK;
    for (int i = 0; i < n * n; ++i) across[i].size = 0;
    flat = linesOf(cols * cols, rows * rows, crossK, [&](int i, int at, int step) {
      for (int j = 0; j < crossK; ++j, at += step) {
        const int m = cellOf(cols, rows, at);
        slots[i * crossK + j] = m;
        Cross &row = across[m];
        row.lines[row.size++] = i;
      }
      spans[i] = slots[i * crossK] / n != slots[i * crossK + crossK - 1] / n;
    });
  }

  void load() {
    cols = request.cols; rows = request.rows; k = request.k;
    n = cols * rows;
    full = (1 << n) - 1;
    leftColumn = full / ((1 << cols) - 1);
    transforms = cols == rows ? 8 : 4;
    for (int i = 0; i < transforms; ++i)
      for (int b = 0; b < n; ++b) sym[i][b] = transform(cols, rows, i, b);
    flat = macroK = crossK = 0;
    count = linesOf(cols, rows, k, [&](int i, int at, int step) {
      int mask = 0;
      for (int j = 0; j < k; ++j, at += step) mask |= 1 << at;
      lines[i] = mask;
    });
    for (int i = 0; i < n; ++i) through[i].size = neighbors[i] = 0;
    for (int i = 0; i < count; ++i) {
      for (int bits = lines[i]; bits; bits &= bits - 1) {
        neighbors[first(bits)] |= lines[i];
        Through &row = through[first(bits)];
        row.masks[row.size++] = lines[i];
      }
    }
    if (small()) for (int v = 0; v < 512; ++v)
      spread[v] = (v & 7) | ((v & 56) << 7) | ((v & 448) << 14);
    if constexpr (!indexed) return;
    for (int i = 0; i < n; ++i) weights[i] = through[i].size * 24;
    if (n > 16) {
      if (k > 2) {
        // 每字节代表八条线，查一次表得到它们覆盖的所有格。
        for (int group = 0; group < 6; ++group) {
          index.split.cover[group][0] = 0;
          auto &cells = index.split.cover[group];
          for (int mask = 1; mask < 256; ++mask) {
            const int i = 8 * group + first(mask);
            cells[mask] = cells[mask & (mask - 1)] | (i < count ? lines[i] : 0);
          }
        }
        fill(index.split.low, 0, 8191);
        fill(index.split.high, 13, full >> 13);
      }
      return;
    }
    index.dense.open[0] = 0;
    auto &open = index.dense.open;
    auto &completions = index.dense.completions;
    memset(completions, 0, (full + 1) * sizeof(*completions));
    memset(open, 0, (full + 1) * sizeof(*open));
    memset(scores, 0, full + 1);
    for (int i = 0; i < count; ++i) {
      const int line = lines[i], outside = full ^ line;
      for (int other = outside;; other = (other - 1) & outside) {
        open[other] |= line;
        const int all = other | line;
        ++scores[all];
        for (int bits = line; bits; bits &= bits - 1) completions[all ^ (bits & -bits)] |= bits & -bits;
        if (!other) break;
      }
    }
  }

  void fill(Half *part, int shift, int mask) const {
    memset(part, 0, (mask + 1) * sizeof(Half));
    for (int i = 0; i < count; ++i) {
      const int line = (lines[i] >> shift) & mask, outside = mask ^ line;
      const u64 bit = u64(1) << i;
      for (int other = outside;; other = (other - 1) & outside) {
        const int all = other | line;
        part[all].complete |= bit;
        for (int bits = line; bits; bits &= bits - 1) part[all ^ (bits & -bits)].oneShort |= bit;
        if (!other) break;
      }
    }
  }

  u64 complete(int x) const { return index.split.low[x & 8191].complete & index.split.high[x >> 13].complete; }

  int adjacent(int x) const {
    const int horizontal = ((x << 1) & (full ^ leftColumn)) | ((x & ~leftColumn) >> 1);
    const int row = x | horizontal;
    return full & (horizontal | (row << cols) | (row >> cols));
  }

  int winning(int x) const {
    if (n <= 16) return completions(x);
    if (k == 2) return adjacent(x) & ~x;
    const Half &a = index.split.low[x & 8191], &b = index.split.high[x >> 13];
    const auto &cover = index.split.cover;
    const u64 bits = (a.oneShort & b.complete) | (a.complete & b.oneShort);
    int mask = cover[0][bits & 255] | cover[1][(bits >> 8) & 255] |
               cover[2][(bits >> 16) & 255] | cover[3][(bits >> 24) & 255];
    if (count > 32) mask |= cover[4][(bits >> 32) & 255] | cover[5][bits >> 40];
    return mask & ~x;
  }

  int made(int x, int c) const {
    if (indexed && n <= 16) return scores[x] - scores[x ^ (1 << c)];
    if (k == 2) return pop(neighbors[c] & x) - 1;
    const auto &row = through[c];
    int result = 0;
    for (int i = 0; i < row.size; ++i) result += !(row.masks[i] & ~x);
    return result;
  }

  int macroWinning(int x) const {
    if (macroK == k) return winning(x);
    int targets = 0;
    for (int i = 0; i < macroCount; ++i) {
      const int missing = macros[i] & ~x;
      if (!(missing & (missing - 1))) targets |= missing;
    }
    return targets;
  }

  int macroLines(int x) const {
    if (macroK == k) return points(x);
    int total = 0;
    for (int i = 0; i < macroCount; ++i) total += !(macros[i] & ~x);
    return total;
  }

  int points(int x) const {
    if (indexed && n <= 16) return scores[x];
    if (k > 2) {
      if constexpr (indexed) return __builtin_popcountll(complete(x));
      int total = 0;
      for (int i = 0; i < count; ++i) total += !(lines[i] & ~x);
      return total;
    }
    const int rest = x & ~leftColumn;
    return pop(rest & (x << 1)) + pop(x & (x << cols)) +
      pop(rest & (x << (cols + 1))) + pop(x & (rest << (cols - 1)));
  }

  // 位 0、1 分别表示先手、后手已没有包含空格的潜在线。
  int stuck(int x, int o) const {
    const int empty = full ^ (x | o);
    if constexpr (!indexed) {
      int mask = 3;
      for (int i = 0; i < count && mask; ++i) if (lines[i] & empty) {
        if (!(lines[i] & o)) mask &= ~1;
        if (!(lines[i] & x)) mask &= ~2;
      }
      return mask;
    }
    if (n <= 16) return !(index.dense.open[o] & empty) | (!(index.dense.open[x] & empty) << 1);
    if (k > 2) return !(complete(full ^ o) & ~complete(x)) |
                       (!(complete(full ^ x) & ~complete(o)) << 1);
    const int near = adjacent(empty);
    return !(near & ~o) | (!(near & ~x) << 1);
  }
};
static Geometry grid;
