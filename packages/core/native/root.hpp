static Kernel kernelFor() {
  if (grid.combined || request.classic() || !grid.small()) return General;
  for (int i = 0; i < 9; ++i) if (request.routes[i] != i) return General;
  if (grid.scoring) return request.both(Never) && request.end && !request.crossK && request.ranking == ByMoves && request.fallback == 3
    ? Scoring : General;
  return !request.target && request.both(Line) && !request.end &&
    request.owner == First && !request.ranking ? Standard : General;
}

// 一手胜优先，其次排除对方一手可胜的落点。若无安全走法，保留所有候选。
static int claimThreats(const Turn &t, const Local *boards, int p) {
  if (grid.scoring || grid.combined) return 0;
  int goals = request.target ? (pop(t.own[p]) + 1 >= request.target ? grid.full : 0) : grid.winning(t.own[p]);
  goals &= ~(request.owner == First ? t.own[0] | t.own[1] : t.own[p]);
  int mask = 0;
  for (int bits = goals & t.anyOpen(); bits; bits &= bits - 1) {
    const int b = first(bits);
    if (boards[b].wins(p)) mask |= 1 << b;
  }
  return mask;
}

static bool maySettle(const Turn &t, const Local *boards) {
  if (grid.combined) return true;
  if (!grid.scoring && !request.ranking) return false;
  if (!request.end) return pop(t.open[0]) <= 2 || pop(t.open[1]) <= 2;
  if (!request.both(Never)) return true;
  for (int i = 0; i < grid.n; ++i) if (pop(boards[i].empty()) <= 2) return true;
  return false;
}

static bool losingReply(const Turn &t, Local *boards, int threats, bool settle) {
  int choices = t.legal();
  if (!settle) choices &= threats;
  for (; choices; choices &= choices - 1) {
    const int b = first(choices);
    const Local before = boards[b];
    for (int bits = settle ? before.empty() : before.wins(t.side); bits; bits &= bits - 1) {
      Turn child = t;
      const int result = child.put(boards, b, first(bits));
      boards[b] = before;
      if (result == t.side + 1) return true;
    }
  }
  return false;
}

static bool tactics(Moves &moves, const Turn &t, Local *boards, bool checkSingle = false) {
  if (!t.ply || (!checkSingle && moves.count < 2)) return false;
  const bool settle = maySettle(t, boards);
  const int theirs = claimThreats(t, boards, t.side ^ 1);
  const int ours = claimThreats(t, boards, t.side);
  if (!settle && !theirs && !(ours & t.legal())) return false;
  int safe[MOVES], n = 0, won = 0;
  for (int i = 0; i < moves.count; ++i) {
    const int m = moves.items[i], b = m / grid.n, c = m % grid.n;
    if (won && !settle && !(ours & (1 << b))) continue;
    Turn child = t;
    const Local before = boards[b];
    const int result = child.put(boards, b, c);
    if (result == t.side + 1) moves.items[won++] = m;
    else if (!won && (result == 3 || (!result && !losingReply(child, boards, theirs, settle)))) safe[n++] = m;
    boards[b] = before;
  }
  if (won) moves.count = won;
  else if (n) {
    moves.count = n;
    __builtin_memcpy(moves.items, safe, n * sizeof(int));
  }
  return won != 0;
}

static double potential(int mine, int theirs) {
  const int left = (request.crossK ? grid.crossK : grid.k) - mine - theirs;
  if (!theirs) return left == 1 ? 1.15 : left == 2 ? .26 : .16 / (left - 1);
  if (!mine) return left == 1 ? .57 : left == 2 ? .14 : .12 / (left - 1);
  return 0;
}

static int rootPrior(int m, const Turn &t, const Local *boards) {
  const int p = t.side, q = p ^ 1, b = m / grid.n, c = m % grid.n;
  const int unowned = ~(t.own[0] | t.own[1]);
  double v = 0;
  if (request.owner != First || (unowned & (1 << b))) {
    if (request.crossK) {
      const auto &row = grid.across[m];
      for (int i = 0; i < row.size; ++i) {
        int a = 0, d = 0;
        for (int j = 0; j < grid.crossK; ++j) {
          const int mark = request.marks[grid.slots[row.lines[i] * grid.crossK + j]];
          a += mark == p + 1;
          d += mark == q + 1;
        }
        v += potential(a, d);
      }
    } else {
      const auto &row = grid.through[c];
      for (int i = 0; i < row.size; ++i) {
        const int mask = row.masks[i];
        v += potential(pop(mask & boards[b].marks[p]), pop(mask & boards[b].marks[q]));
      }
    }
    if (request.macroWin && grid.macroK == grid.k) {
      double lanes = 0;
      const auto &row = grid.through[b];
      for (int i = 0; i < row.size; ++i) {
        const int mask = row.masks[i];
        if (!(mask & t.own[q])) lanes += 1 + pop(mask & t.own[p]);
        if (!(mask & t.own[p])) lanes += .6 + pop(mask & t.own[q]);
      }
      v *= .4 + .17 * lanes;
    }
  }
  const int to = request.routes[c];
  int free = boards[to].empty();
  if (!(t.open[q] & (1 << to))) free = 0;
  if (b == to) free &= ~(1 << c);
  if (!free || (b == to && request.ban[q] == Line && (boards[b].wins(p) & (1 << c)))) v -= .72;
  else if ((unowned & (1 << to)) && (boards[to].wins(q) & free)) v -= 1.06;
  return int(__builtin_floor(v * 1024 + .5));
}

struct Root : Moves {
  int sym;

  void prepare(bool simulation) {
    Turn t;
    Local boards[BOARDS];
    t.load(simulation ? boards : nullptr);
    list(t);
    sym = t.ply < 3 ? symmetryMask() : 1;
    if (sym != 1) {
      int n = 0;
      for (int i = 0; i < count; ++i)
        if (representativeOf(sym, items[i]) == items[i]) items[n++] = items[i];
      count = n;
    }
    if (!simulation) return;
    if (!request.classic()) tactics(*this, t, boards);
    Rng rng{request.seed};
    for (int i = count - 1; i > 0; --i) {
      const int j = rng.sample(i + 1), m = items[i];
      items[i] = items[j];
      items[j] = m;
    }
    request.seed = rng.seed;
    if (request.classic()) return;
    if (grid.k >= 4 || grid.n > (request.crossK ? 9 : 16))
      for (int i = 0; i < count; ++i) items[i] |= 1024 | (u32(rootPrior(items[i], t, boards)) << 11);
  }

  int pickImage(int m, Rng &rng) const {
    if (sym == 1) return m;
    int images[8], n = 0;
    for (int bits = sym; bits; bits &= bits - 1) {
      const auto &map = grid.sym[first(bits)];
      const int v = map[m / grid.n] * grid.n + map[m % grid.n];
      int j = 0;
      while (j < n && images[j] < v) ++j;
      if (j < n && images[j] == v) continue;
      for (int k = n++; k > j; --k) images[k] = images[k - 1];
      images[j] = v;
    }
    return n > 1 ? images[rng.sample(n)] : m;
  }
};
static Root rootMoves;
