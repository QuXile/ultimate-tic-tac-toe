#pragma once
#include <array>

static bool prepareGame(const int *input, int words) {
  if (words * sizeof(int) != sizeof(request)) return false;
  std::memcpy(&request, input, sizeof(request));
  if (request.ply || request.side || request.next != 9) return false;
  const auto profile = request.profile();
  if (profile == CrossPlay) {
    if (request.cols != 3 || request.rows != 3 || request.k != 3 || !request.identity() ||
        !request.both(Never) || !request.end || request.ranking != ByMoves || request.fallback != 3) return false;
  } else if (request.kernel(profile) == General && !request.lineLead(profile)) return false;
  grid.configure();
  return true;
}

struct Board : Turn {
  Local boards[9]{};

  Board() { load(); }

  int play(int m) {
    const int b = m / 9, c = m % 9;
    if (request.crossK) return Turn::put<Scoring>(boards, b, c);
    auto &here = boards[b];
    const int made = here.put(side, c);
    int decision = None;
    const int result = advance<General, true>(here, b, c, made, 0, &decision);
    if (result > 0) { next = 9; open[side] = 0; }
    return result < 0 ? settle() : result;
  }

  int legal(int *moves) const {
    int n = 0;
    for (int bs = Turn::legal(); bs; bs &= bs - 1) {
      const int b = first(bs);
      for (int cs = boards[b].empty(); cs; cs &= cs - 1) moves[n++] = 9 * b + first(cs);
    }
    return n;
  }

  int winMove() const {
    if (grid.scoring) {
      if (next == 9) return -1;
      int bits = boards[next].empty();
      if (bits != (1 << next)) bits &= ~open[side];
      for (; bits; bits &= bits - 1) {
        Board child = *this;
        const int move = 9 * next + first(bits);
        if (child.play(move) == side + 1) return move;
      }
      return -1;
    }
    // 领先规则下，成线可能只追平。最后一格还可能通过比宫数取胜。
    if (grid.lead) {
      for (int bs = Turn::legal(); bs; bs &= bs - 1) {
        const int b = first(bs), empty = boards[b].empty();
        const bool last = open[side] == (1 << b) && !(empty & (empty - 1));
        if (!last && !(grid.winning(own[side]) & (1 << b))) continue;
        for (int cs = last ? empty : boards[b].wins(side); cs; cs &= cs - 1) {
          Board child = *this;
          const int move = 9 * b + first(cs);
          if (child.play(move) == side + 1) return move;
        }
      }
      return -1;
    }
    for (int bs = Turn::legal() & grid.winning(own[side]); bs; bs &= bs - 1) {
      const int b = first(bs), cs = boards[b].wins(side);
      if (cs) return 9 * b + first(cs);
    }
    return -1;
  }

  void pack(unsigned char *row) const {
    const int playable = Turn::legal();
    for (int b = 0; b < 9; b++) {
      const int me = boards[b].marks[side], them = boards[b].marks[side ^ 1];
      const int can = (playable >> b) & 1;
      const int cells = can ? boards[b].empty() : 0;
      // 将每宫的三个 9 位掩码展开成 9 个字节，低 8 格一次写入。
      const uint64_t low = bytes[me & 255] | (bytes[them & 255] << 1) | (bytes[cells & 255] << 2);
      std::memcpy(row + 9 * b, &low, 8);
      row[9 * b + 8] = (me >> 8) | ((them >> 8) << 1) | ((cells >> 8) << 2);
      row[81 + b] = ((own[side] >> b) & 1) | (((own[side ^ 1] >> b) & 1) << 1) |
                    (can << 2) | (!(open[side] & (1 << b)) << 3) | ((next == b) << 4);
    }
    row[90] = row[91] = 0;
    float global[27] = {float(side == 0), 1, 0, 0, .6f, .6f, .6f, 1};
    global[21] = __builtin_popcount(own[side]) / 9.f;
    global[22] = __builtin_popcount(own[side ^ 1]) / 9.f;
    if (grid.lead) {
      global[7] = 0;
      global[10] = global[20] = 1;
    } else if (grid.scoring) {
      global[1] = global[7] = 0;
      global[3] = global[10] = global[11] = global[17] = 1;
      global[12] = request.crossK != 0;
      for (int i = 0; i < 2; ++i)
        global[21 + i] = request.crossK ? crossPoints(boards, side ^ i) / float(grid.flat) : local[side ^ i] / 72.f;
    }
    global[23] = (ply / 2) / 81.f;
    global[24] = ((ply + 1) / 2) / 81.f;
    global[25] = next == 9;
    std::memcpy(row + 92, global, sizeof(global));
  }

private:
  inline static constexpr auto bytes = [] {
    std::array<uint64_t, 256> t{};
    for (int i = 1; i < 256; i++) t[i] = (t[i >> 1] << 8) | (i & 1);
    return t;
  }();
};
