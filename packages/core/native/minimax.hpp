// 前两枚棋子分属双方，对称变换必须同时固定每枚棋子与指向宫。
template<class Board> static int fixed(const Board &s) {
  int mask = s.next == 9 ? 0 : 1 << s.next;
  for (int b = 0; b < 9; b++) if (s.code[b]) mask |= (1 << b) | (511 ^ table[s.code[b]].empty);
  return mask;
}
static bool representative(int mask, int b, int c) {
  for (int i = 1; i < 8; ++i) {
    const auto &map = grid.sym[i];
    if (9 * map[b] + map[c] >= 9 * b + c) continue;
    int bits = mask;
    while (bits && map[first(bits)] == first(bits)) bits &= bits - 1;
    if (!bits) return false;
  }
  return true;
}

// 相邻两个表项共用一个下标。其余哈希逐位保留，下标占用的 9 至 17 位
// 改存轮次、截断方向和深度。置换表只查第 2 层起，根节点也不入表。
struct [[gnu::packed]] Entry {
  u64 key;
  int score : 21;
  unsigned move : 10, exact : 1;
  int generation() const { return (key >> 1) & 63; }
  int depth(u32 mask) const { return generation() ? 2 + ((u32(key) & mask) >> 8) : 0; }
  bool matches(u64 tag, u32 mask) const { return generation() && !((key ^ tag) & ~u64(mask)); }
  bool cuts(int lower, int beta) const { return exact || (key & 128 ? score >= beta : score <= lower); }
};
static_assert(sizeof(Entry) == 12 && MATE < (1 << 20) && MOVES < 1024);
static Entry *records;

struct Candidate { int m, rank; };
struct SearchBase {
  u64 nodes, nodeLimit;
  bool selective;
  int generation, tableMask, history[2][81], killer[82];
  bool visited(int n = 1) {
    nodes += n;
    if (__builtin_expect(nodes <= nodeLimit, 1)) return true;
    nodes = nodeLimit;
    reply.timedOut = 2;
    return false;
  }
  bool reset(int depth, bool bounded) {
    selective = bounded;
    int slots = 1 << (depth <= 5 ? 10 : depth <= 7 ? 12 : depth <= 13 ? 15 : 18);
    if (!reserve((slots * sizeof(Entry) + SLOT - 1) / SLOT)) return false;
    records = reinterpret_cast<Entry *>(storage);
    nodes = 0;
    nodeLimit = request.cap > 0 ? u64(request.cap) : ~u64(0);
    if (continuation && tableMask == slots - 2 && generation < 63) {
      ++generation;
      for (auto &row : history) for (int &h : row) h >>= 1;
    } else {
      generation = 1;
      tableMask = slots - 2;
      memset(records, 0, slots * sizeof(Entry));
      memset(history, 0, sizeof(history));
      memset(killer, -1, sizeof(killer));
    }
    return true;
  }
};

// 末两层由各规则直接计算。更深时共用置换表、走法排序和历史启发。
template<int N, class Engine, class Board>
static int searchMoves(Engine &engine, const Board &s, int d, int lower, int beta) {
  Entry *pair = &records[s.hash & engine.tableMask];
  const u32 mask = engine.tableMask;
  Entry *e = pair;
  if (!e->matches(s.hash, mask)) e++;
  int hint = -1;
  if (e->matches(s.hash, mask)) {
    if (e->depth(mask) >= d && e->cuts(lower, beta)) {
      if (e->generation() != engine.generation) {
        ++reply.reused;
        e->key = (e->key & ~u64(126)) | (engine.generation << 1);
      }
      return e->score;
    }
    hint = e->move;
  }
  int pick = hint, best = -INF;
  if (hint >= 0) best = engine.probe(s, hint, d, lower, beta, false);
  if (best < beta && !reply.timedOut) {
    int moves[N];
    const int count = engine.order(s, hint, moves);
    for (int i = 0; i < count && !reply.timedOut; i++) {
      int idx = i;
      for (int k = i + 1; k < count; k++)
        if (moves[k] > moves[idx]) idx = k;
      int m = -moves[idx] & 1023;
      moves[idx] = moves[i];
      moves[i] = m;
      const int a = max(lower, best);
      int v;
      // 限量搜索的后排应手先减两层，保持行棋方一致。可能截断时再按原深度验证。
      if (engine.selective && d >= 6 && i + (hint >= 0) >= 3 && beta == lower + 1 &&
          m != engine.killer[s.ply] && abs(a) < MATE - MOVES) {
        v = engine.probe(s, m, d - 2, a, beta, true);
        if (v > a && !reply.timedOut) v = engine.probe(s, m, d, a, beta, true);
      } else v = engine.probe(s, m, d, a, beta, best != -INF);
      if (v > best) {
        best = v;
        pick = m;
      }
      if (v >= beta) {
        const int penalty = min(128, d * d);
        for (int j = 0; j < i; ++j) {
          int &h = engine.history[s.side][moves[j]];
          h -= (h * penalty) >> 8;
        }
        break;
      }
    }
  }
  if (reply.timedOut) return 0;
  if (best >= beta) {
    engine.killer[s.ply] = pick;
    int bonus = min(256, d * d);
    int &h = engine.history[s.side][pick];
    h += bonus - ((h * bonus) >> 10);
  }
  if (!pair->matches(s.hash, mask) &&
      (pair[1].matches(s.hash, mask) || pair->depth(mask) > pair[1].depth(mask))) ++pair;
  if (pick >= 0 && (d >= pair->depth(mask) || pair->generation() != engine.generation)) {
    const u32 info = ((d - 2) << 8) | ((best >= beta) << 7) | (engine.generation << 1);
    *pair = {(s.hash & ~u64(mask)) | info, best, u32(pick), best > lower && best < beta};
  }
  return best;
}
