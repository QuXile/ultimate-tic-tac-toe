// 格号在宿主、模型和传输层均为宫号 × 宫格数 + 格号。
struct Moves {
  int count, items[MOVES];

  void list(const Turn &turn) {
    count = 0;
    if (request.outcome) return;
    for (int bits = turn.legal(); bits; bits &= bits - 1) {
      const int b = first(bits);
      int cells = turn.ply ? grid.full : request.opening[b];
      for (; cells; cells &= cells - 1) {
        const int m = b * grid.n + first(cells);
        if (!request.marks[m]) items[count++] = m;
      }
    }
  }
};

static inline int symmetryMask() {
  int mask = 1;
  for (int i = 1; i < grid.transforms; ++i) {
    const auto &map = grid.sym[i];
    if (request.next != grid.n && map[request.next] != request.next) continue;
    bool same = true;
    for (int b = 0; b < grid.n && same; ++b) {
      const int to = map[b];
      same = map[request.routes[b]] == request.routes[to] &&
             request.owners[b] == request.owners[to] &&
             !(((request.open[0] >> b) ^ (request.open[0] >> to)) & 1) &&
             !(((request.open[1] >> b) ^ (request.open[1] >> to)) & 1);
      for (int c = 0; c < grid.n && same; ++c) {
        same = request.marks[b * grid.n + c] == request.marks[to * grid.n + map[c]];
        if (!request.ply) same &= !(((request.opening[b] >> c) ^ (request.opening[to] >> map[c])) & 1);
      }
    }
    if (same) mask |= 1 << i;
  }
  return mask;
}

static inline int representativeOf(int mask, int move) {
  int rep = move;
  for (int bits = mask & ~1; bits; bits &= bits - 1) {
    const auto &map = grid.sym[first(bits)];
    rep = min(rep, map[move / grid.n] * grid.n + map[move % grid.n]);
  }
  return rep;
}

static inline int lineMark(const int *line) {
  const int mark = request.marks[line[0]];
  if (!mark) return 0;
  for (int j = 1; j < grid.crossK; ++j) if (request.marks[line[j]] != mark) return 0;
  return mark;
}

// 完整落子就地更新交换区。失败时不改局面，成功时保留终局指引、双方绝对分和归属历史。
static inline int playChecked(int b, int c, int *output) {
  if (unsigned(b) >= unsigned(grid.n) || unsigned(c) >= unsigned(grid.n)) return -1;
  if (request.outcome) return -2;
  if (!request.ply && !(request.opening[b] & (1 << c))) return -3;
  if (request.next != grid.n && b != request.next) return -4;
  const int m = b * grid.n + c;
  if (request.marks[m]) return -5;
  Turn t;
  t.load();
  if (!(t.legal() & (1 << b))) return -6;
  Local here;
  here.load(b);
  const int p = t.side, made = here.put(p, c);
  request.marks[m] = p + 1;
  int decision = None;
  const int spans = request.crossK ? t.spanningGain<true>(nullptr, m) : 0;
  const int end = t.advance<General, true>(here, b, c, made, spans, &decision);
  request.owners[b] = (t.own[0] & (1 << b)) ? 1 : (t.own[1] & (1 << b)) ? 2 : 0;
  request.last = t.last;
  request.local[p] = t.local[p];
  request.spanning[p] = t.spanning[p];
  request.scores[0] = t.score(0);
  request.scores[1] = t.score(1);
  request.side = t.side;
  request.ply = t.ply;
  request.next = t.next;
  request.open[0] = t.open[0];
  request.open[1] = t.open[1];
  request.outcome = end < 0 ? t.settle(&decision) : end;
  output[0] = !here.empty() << b;
  output[1] = end > 0 ? Victory : -end;
  output[2] = decision;
  return request.outcome;
}
