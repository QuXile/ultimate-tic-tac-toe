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

struct Entry {
  u64 hash;
  int score;
  int16_t move : 12;
  uint16_t flag : 4;
  uint16_t depth : 10, generation : 6;
};
static_assert(sizeof(Entry) == SLOT);
static Entry *records;

struct Candidate { int m, rank; };
template<int N> struct SearchBase {
  u64 nodes, nodeLimit;
  bool selective;
  int generation, tableMask, history[2][N], killer[N + 1];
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
    if (!reserve(slots)) return false;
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
  Entry *e = pair;
  if (!e->depth || e->hash != s.hash) e++;
  int hint = -1;
  if (e->depth && e->hash == s.hash) {
    if (e->depth >= d && (!e->flag || (e->flag == 1 ? e->score >= beta : e->score <= lower))) {
      if (e->generation != engine.generation) {
        ++reply.reused;
        e->generation = engine.generation;
      }
      return e->score;
    }
    hint = e->move;
  }
  int pick = hint, best = -INF;
  if (hint >= 0) best = engine.probe(s, hint, d, lower, beta, false);
  if (best < beta && !reply.timedOut) {
    int local[N == MOVES ? 1 : N];
    int *moves = local;
    if constexpr (N == MOVES) moves = engine.pending + ((MOVES - s.ply) * (MOVES - s.ply - 1)) / 2;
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
  e = pair;
  if ((e->hash != s.hash || !e->depth) && ((e[1].hash == s.hash && e[1].depth) || e->depth > e[1].depth)) e++;
  if (d >= e->depth || e->generation != engine.generation)
    *e = {s.hash, best, (int16_t)pick, (uint8_t)(best >= beta ? 1 : best > lower ? 0 : 2), (uint16_t)d, (uint16_t)engine.generation};
  return best;
}
