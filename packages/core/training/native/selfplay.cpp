#include "../../native/game.hpp"
#include "selfplay_board.hpp"
#include "../../native/puct.hpp"
#include <algorithm>
#include <cmath>
#include <random>
#include <vector>

#ifdef _WIN32
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C"
#endif

namespace {
using puct::unknown;
struct Node {
  float prior = 0, sum = 0;
  int n = 0, first = 0;
  int8_t len = 0, move = -1, proof = unknown;
};

struct Result {
  int pick, visits, reused, proof, votes[81];
};

struct Tree {
  Board board, leaf;
  std::vector<Node> nodes{Node{}}, scratch;
  std::mt19937 rng;
  int path[82]{}, depth, reused, target;
  float noise;

  // 只复制保留分支，索引在 vector 扩容后仍然有效。
  void keep(int from, int to) {
    const Node &src = nodes[from];
    scratch[to] = src;
    if (!src.len) return;
    int start = (int)scratch.size();
    scratch[to].first = start;
    scratch.resize(start + src.len);
    for (int j = 0; j < src.len; ++j) keep(src.first + j, start + j);
  }

  int play(int m, bool reuse) {
    int moves[81], count = board.legal(moves);
    if (std::find(moves, moves+count, m) == moves+count) return -1;
    int result = board.play(m);
    if (!result && reuse) {
      const Node &root = nodes[0];
      for (int i = root.first; i < root.first + root.len; ++i) {
        if (nodes[i].move != m || !nodes[i].n) continue;
        scratch.resize(1);
        keep(i, 0);
        nodes.swap(scratch);
        return 0;
      }
    }
    nodes.assign(1, Node{});
    return result;
  }

  void mix() {
    Node &r = nodes[0];
    if (noise == 0 || r.len < 2 || r.proof != unknown) return;
    std::gamma_distribution<float> gamma(10.f / r.len);
    float weights[81], sum = 0;
    for (int j = 0; j < r.len; ++j) sum += weights[j] = gamma(rng);
    for (int j = 0; j < r.len; ++j) {
      float &p = nodes[r.first + j].prior;
      p = (1-noise)*p + noise*weights[j]/sum;
    }
  }

  void backup(float value) {
    puct::backup(nodes.data(), path, depth, value);
  }

  void expand(const float *output) {
    int moves[81], count = leaf.legal(moves), start = (int)nodes.size();
    int id = path[depth];
    nodes[id].first = start;
    nodes[id].len = count;
    nodes.resize(start + count);
    puct::priors(nodes.data() + start, count, moves, output + 1, [](float x) { return std::exp(x); });
    if (!depth) mix();
    backup(output[0]);
  }

  bool probe(int limit, float exploration, bool tactics, unsigned char *row) {
    while (nodes[0].proof == unknown && nodes[0].n < limit &&
           !(nodes[0].len == 1 && nodes[0].n)) {
      depth = 0;
      int result = 0, id = 0;
      leaf = board;
      while (!result && nodes[id].len) {
        id = path[++depth] = puct::select(nodes.data(), id, exploration);
        result = leaf.play(nodes[id].move);
      }
      if (result) {
        nodes[id].proof = result == 3 ? 0 : result == leaf.side + 1 ? 1 : -1;
        backup(0);
        continue;
      }
      const int win = tactics ? leaf.winMove() : -1;
      if (win >= 0) {
        nodes[id].proof = 1;
        nodes[id].first = (int)nodes.size();
        nodes[id].len = 1;
        Node child;
        child.move = win;
        child.prior = 1;
        child.proof = -1;
        nodes.push_back(child);
        backup(1);
        continue;
      }
      leaf.pack(row);
      return true;
    }
    return false;
  }

  bool ambiguous() const {
    const Node &root = nodes[0];
    if (root.proof != unknown || root.len < 2) return false;
    int high = 0, second = 0, sum = 0;
    for (int i = root.first; i < root.first+root.len; ++i) {
      if (nodes[i].proof == 1) continue;
      int n = nodes[i].n;
      sum += n;
      if (n > high) { second = high; high = n; }
      else second = std::max(second, n);
    }
    return second > 0 && (2*second >= high || 2*high <= sum);
  }

  void finish(float temperature, Result &out) {
    const Node &r = nodes[0];
    out = {-1, r.n, reused, r.proof, {}};
    double high = -1;
    for (int i = r.first; i < r.first + r.len; ++i) {
      const Node &c = nodes[i];
      if (!puct::eligible(r, c)) continue;
      out.votes[c.move] = c.n;
      const double score = c.n + .5*c.prior;
      if (score > high) { out.pick = c.move; high = score; }
    }
    // 单一着法、直接取胜或没有可用访问时，策略只支持最终选点。
    if (high < 1) out.votes[out.pick] = 1;
    else if (temperature > 0 && r.proof == unknown) {
      double weights[81];
      for (int i = 0; i < 81; ++i)
        weights[i] = out.votes[i] ? std::pow(double(out.votes[i])/out.votes[out.pick], 1./temperature) : 0;
      out.pick = std::discrete_distribution<int>(weights, weights+81)(rng);
    }
  }
};
}

API Tree *make_trees(int n, const int *input, int words) {
  return prepareGame(input, words) ? new Tree[n] : nullptr;
}
API void free_trees(Tree *trees) { delete[] trees; }

API int reset_tree(Tree *trees, int slot, uint32_t seed, const int *prefix, int length) {
  Tree &t = trees[slot];
  t.nodes.assign(1, Node{});
  t.board = Board{};
  t.rng.seed(seed);
  for (int i = 0; i < length; ++i) if (t.play(prefix[i], false)) return -1;
  return 0;
}

API int advance_tree(Tree *trees, int slot, int move, int reuse) {
  return trees[slot].play(move, reuse);
}

// 局面分析的直接预测比较所有落子后的价值。第 0 帧供调用端核对重放位置，
// 第 m+1 帧仅在 m 合法且没有终局时有效，不改变原棋局。
API void candidate_frames(Tree *tree, unsigned char *frames, int *outcomes) {
  const Board &parent = tree->board;
  parent.pack(frames);
  std::fill_n(outcomes, 81, -1);
  int moves[81], count = parent.legal(moves);
  for (int i = 0; i < count; ++i) {
    const int m = moves[i];
    Board child = parent;
    outcomes[m] = child.play(m);
    if (!outcomes[m]) child.pack(frames + (m+1)*200);
  }
}

// 每盘至多挂起一个叶子。原地收紧待评估队列，GPU 结果按上一批的顺序回填。
API int search_batch(Tree *trees, int *slots, int n, int pending, int limit, float exploration, int tactics,
                     float noise, unsigned char *inputs,
                     const float *outputs, Result *results, const float *sampling) {
  int count = 0, finished[512], done = 0;
  for (int i = 0; i < n; ++i) {
    int slot = slots[i];
    Tree &t = trees[slot];
    const bool sample = sampling && t.board.ply < int(sampling[slot*2+1]);
    if (i < pending) {
      const float *out = outputs + i*82;
      bool finite = true;
      for (int j = 0; j < 82; ++j) finite &= std::isfinite(out[j]);
      if (!finite) return -1;
      t.expand(out);
    } else {
      t.target = limit;
      t.noise = sample ? noise : 0;
      t.reused = t.nodes[0].n;
      if (t.reused) t.mix();
    }
    bool waiting = t.probe(t.target, exploration, tactics, inputs + count*200);
    if (sampling && !waiting && t.target == limit && t.ambiguous()) {
      t.target = limit*2;
      waiting = t.probe(t.target, exploration, tactics, inputs + count*200);
    }
    if (waiting) slots[count++] = slot;
    else {
      t.finish(sample ? sampling[slot*2] : 0, results[slot]);
      finished[done++] = slot;
    }
  }
  std::copy_n(finished, done, slots+count);
  return count;
}
