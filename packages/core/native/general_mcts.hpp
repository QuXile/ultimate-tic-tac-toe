namespace general {
struct State : Turn {
  static constexpr int unit = 256;
  Local boards[BOARDS];

  void init() { load(boards); }

  int count() const {
    if (next != grid.n) return pop(boards[next].empty());
    int n = 0;
    for (int bits = open[side]; bits; bits &= bits - 1) n += pop(boards[first(bits)].empty());
    return n;
  }

  Move at(int rank) const {
    int b = next;
    if (b == grid.n) {
      int bits = open[side];
      for (;;) {
        b = first(bits);
        const int size = pop(boards[b].empty());
        if (rank < size) break;
        rank -= size;
        bits &= bits - 1;
      }
    }
    return {b, nth(boards[b].empty(), rank)};
  }

  int put(int b, int c) { return Turn::put(boards, b, c); }

  int play(Move m) { return put(m.board, m.cell); }

  static int pick(Rng &rng, int mask) {
    return nth(mask, rng.sample(pop(mask)));
  }

  int expand(Move m, int &prior) {
    if (grid.lead && !request.classic()) {
      const int b = m.board, bit = 1 << m.cell, p = side;
      const int block = !!(leadMoves(boards[b], p ^ 1) & bit);
      const int before = p ? -diff : diff;
      const int result = play(m);
      if (!result) {
        const int gain = (p ? -diff : diff) - before;
        const int danger = next == 9 ? 120 : leadMoves(boards[next], side) ? 160 : 0;
        prior = 150 * gain + 90 * block + 16 * (grid.through[m.cell].size - 2) - danger;
      }
      return result;
    }
    const bool valueClaim = request.target || (grid.combined && (request.macroWin ||
      (request.boardWeight && (request.goalScore || (request.ranking & 15) == Score))));
    if (!valueClaim || request.classic()) return play(m);
    const int b = m.board, c = m.cell, bit = 1 << c;
    int v = 0;
    if (request.owner != First || !((own[0] | own[1]) & (1 << b))) {
      const Local &l = boards[b];
      v = l.wins(side) & bit ? 20 : l.wins(side ^ 1) & bit ? 11 : grid.through[c].size - 2;
    }
    const int result = put(b, c);
    if (!result) {
      if (next == grid.n) v -= 15;
      else if ((request.owner != First || !((own[0] | own[1]) & (1 << next))) && boards[next].wins(side)) v -= 22;
      prior = (v * unit + (v < 0 ? -10 : 10)) / 20;
    }
    return result;
  }

  int freeClaim() const {
    int take = 0;
    for (int bits = open[side] & ~(request.owner == First ? own[0] | own[1] : own[side]); bits; bits &= bits - 1) {
      const int b = first(bits);
      if (boards[b].wins(side)) take |= 1 << b;
    }
    if (!take || !request.macroWin) return take;
    const int goal = grid.macroWinning(own[side]) & take;
    return goal ? goal : take;
  }

  // 无落子限制时只需维护宫内位图，终局一次统计所有连线。
  template<bool Solve, bool End>
  int unrestrictedScore(Rng &rng, int &choices, u32 &steps, bool guide) {
    for (;;) {
      int c;
      const int mask = !End && next == grid.n ? 0 : boards[next].empty();
      if (!mask) {
        if constexpr (End) break;
        next = grid.n;
        const int left = count();
        if (!left) break;
        if constexpr (Solve) choices |= (left > 1) << side;
        const Move m = at(rng.sample(left));
        next = m.board;
        c = m.cell;
      } else {
        if constexpr (Solve) choices |= !!(mask & (mask - 1)) << side;
        int options = 0;
        if (guide) {
          options = boards[next].wins(side);
          if (!options) options = boards[next].wins(side ^ 1);
        }
        c = pick(rng, options ? options : mask);
      }
      if constexpr (!Solve) ++steps;
      auto &l = boards[next];
      l.marks[side] |= 1 << c;
      if (guide && grid.n > 16) l.threats[side] = grid.winning(l.marks[side]);
      next = request.routes[c];
      side ^= 1;
    }
    if (request.crossK) diff = crossPoints(boards, 0) - crossPoints(boards, 1);
    else {
      diff = 0;
      for (int b = 0; b < grid.n; ++b)
        diff += grid.points(boards[b].marks[0]) - grid.points(boards[b].marks[1]);
    }
    return settle();
  }

  // 双方成线后都不能再进入本宫。随机模拟不挑威胁点，可直接检查新位图中有无整条线。
  // 只在树外使用，模拟结束后整份状态丢弃。抽样次序、归属、路由和结算沿用通用逻辑。
  template<bool Solve> int randomLines(Rng &rng, int &choices, u32 &steps) {
    for (;;) {
      const int n = count();
      if constexpr (Solve) choices |= (n > 1) << side;
      else ++steps;
      const auto m = at(rng.sample(n));
      auto &l = boards[m.board];
      const int before = l.marks[side], mark = l.marks[side] = before | (1 << m.cell);
      const bool made = grid.n <= 16 ? grid.scores[mark] != 0 :
        grid.k == 2 ? (grid.neighbors[m.cell] & before) != 0 : grid.complete(mark) != 0;
      const int result = advance<Standard>(l, m.board, m.cell, made);
      if (result) return result > 0 ? result : settle();
    }
  }

  template<bool Solve> int simulate(Rng &rng, int &choices, u32 &steps) {
    if (!request.cap && grid.scoring && request.both(Never)) {
      const bool guide = !request.classic() && (!request.crossK || grid.k < max(grid.rows, grid.cols));
      return request.end ? unrestrictedScore<Solve, true>(rng, choices, steps, guide)
                         : unrestrictedScore<Solve, false>(rng, choices, steps, guide);
    }
    if (request.classic()) {
      if (!request.cap && !grid.scoring && !grid.combined && request.owner == First && request.both(Line))
        return randomLines<Solve>(rng, choices, steps);
      for (int step = 0;; ++step) {
        if (request.cap && step >= request.cap) { choices = 3; return 3; }
        const int n = count();
        if constexpr (Solve) choices |= (n > 1) << side;
        else ++steps;
        if (const int result = play(at(rng.sample(n)))) return result;
      }
    }
    const bool guide = request.macroWin || request.target || !request.crossK || grid.k < max(grid.rows, grid.cols);
    if (request.cap) return rollout<Solve, General, true>(rng, choices, steps, guide);
    if (grid.lead) return rollout<Solve, LeadRollout>(rng, choices, steps, true);
    if (!grid.scoring && !grid.combined && request.owner == First &&
        request.ban[0] == request.ban[1] && request.ban[0] <= BothStuck)
      return rollout<Solve, Standard>(rng, choices, steps, true);
    return rollout<Solve, General>(rng, choices, steps, guide);
  }

  template<bool Solve, Kernel Mode, bool Capped = false>
  int rollout(Rng &rng, int &choices, u32 &steps, bool guide) {
    int left = request.cap;
    for (;;) {
      if constexpr (Capped) if (!left--) { choices = 3; return 3; }
      if constexpr (!Solve) ++steps;
      int b = next, c, win = 0;
      if (b != grid.n) {
        const Local &l = boards[b];
        const int mask = l.empty();
        if constexpr (Solve) choices |= !!(mask & (mask - 1)) << side;
        int preferred = 0;
        if (Mode == LeadRollout || (guide && (request.owner != First || !((own[0] | own[1]) & (1 << b))))) {
          win = preferred = l.wins(side);
          if (!preferred) preferred = l.wins(side ^ 1);
        }
        if (!preferred) preferred = mask;
        c = pick(rng, preferred);
      } else {
        const int take = Mode != General || request.macroWin || request.target ? freeClaim() : 0;
        if constexpr (Solve) {
          const int mask = boards[first(open[side])].empty();
          choices |= !!((open[side] & (open[side] - 1)) | (mask & (mask - 1))) << side;
        }
        if (take) {
          b = pick(rng, take);
          const int mask = win = boards[b].wins(side);
          c = pick(rng, mask);
        } else {
          const Move m = at(rng.sample(count()));
          b = m.board; c = m.cell;
        }
      }
      if constexpr (Mode != General) {
        auto &l = boards[b];
        l.marks[side] |= 1 << c;
        if (Mode == Standard && grid.n > 16 && !win) l.threats[side] = grid.winning(l.marks[side]);
        const int result = advance<Mode>(l, b, c, win);
        if (result) return result > 0 ? result : settle();
      } else {
        const int result = put(b, c);
        if (result) return result;
      }
    }
  }
  int reward(int result, int player) const {
    if (grid.scoring && !request.classic()) return scoreReward(result, player, diff);
    return result == 3 ? unit / 2 : result == 1 + player ? unit : 0;
  }
};
}
