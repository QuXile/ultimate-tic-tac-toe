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
  // 搜索最多 4096 次，每次至多加入 81 个节点。24 位足够保存首个孩子的下标。
  int first : 24;
  int proof : 8;
  uint16_t n = 0;
  int8_t len = 0, move = -1;
  Node() : first(0), proof(unknown) {}
};
static_assert(sizeof(Node) == 16);

struct Result {
  int pick, visits, reused, proof, votes[81];
};

struct Tree {
  Board board, leaf;
  std::vector<Node> nodes{Node{}};
  std::mt19937 rng;
  int path[82]{}, depth, reused, target;
  float noise;

  // 只复制保留分支，索引在 vector 扩容后仍然有效。
  void keep(std::vector<Node> &scratch, int from, int to) {
    const Node &src = nodes[from];
    scratch[to] = src;
    if (!src.len) return;
    int start = (int)scratch.size();
    scratch[to].first = start;
    scratch.resize(start + src.len);
    for (int j = 0; j < src.len; ++j) keep(scratch, src.first + j, start + j);
  }

  int play(int m, std::vector<Node> *scratch = nullptr) {
    int moves[81], count = board.legal(moves);
    if (std::find(moves, moves+count, m) == moves+count) return -1;
    int result = board.play(m);
    if (!result && scratch) {
      const Node &root = nodes[0];
      for (int i = root.first; i < root.first + root.len; ++i) {
        if (nodes[i].move != m || !nodes[i].n) continue;
        scratch->resize(1);
        keep(*scratch, i, 0);
        nodes.swap(*scratch);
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
    int chosen = -1;
    for (int i = r.first; i < r.first + r.len; ++i) {
      const Node &c = nodes[i];
      if (!puct::eligible(r, c)) continue;
      out.votes[c.move] = c.n;
      const double score = c.n + .5*c.prior;
      if (score > high) { chosen = i; high = score; }
    }
    out.pick = temperature > 0 ? nodes[chosen].move : puct::decision(nodes.data(), chosen);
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

struct Batch {
  std::vector<Tree> trees;
  // 落子逐局提交，整个批次只需一份续搜搬移空间。
  std::vector<Node> scratch;
  explicit Batch(int n) : trees(n) {}
};
}

API Batch *make_trees(int n, const int *input, int words) {
  return prepareGame(input, words) ? new Batch(n) : nullptr;
}
API void free_trees(Batch *batch) { delete batch; }

API int reset_tree(Batch *batch, int slot, uint32_t seed, const int *prefix, int length) {
  Tree &t = batch->trees[slot];
  t.nodes.assign(1, Node{});
  t.board = Board{};
  t.rng.seed(seed);
  for (int i = 0; i < length; ++i) if (t.play(prefix[i])) return -1;
  return 0;
}

API int advance_tree(Batch *batch, int slot, int move, int reuse) {
  return batch->trees[slot].play(move, reuse ? &batch->scratch : nullptr);
}

// 局面分析的直接预测比较所有落子后的价值。第 0 帧供调用端核对重放位置，
// 第 m+1 帧仅在 m 合法且没有终局时有效，不改变原棋局。
API void candidate_frames(Batch *batch, unsigned char *frames, int *outcomes) {
  const Board &parent = batch->trees[0].board;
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
API int search_batch(Batch *batch, int *slots, int n, int pending, int limit, float exploration, int tactics,
                     float noise, unsigned char *inputs,
                     const float *outputs, Result *results, const float *sampling) {
  int count = 0, finished[512], done = 0;
  // 自弈的难分局面最多加倍，不能突破节点计数和批缓冲区的约定。
  if (limit < 1 || limit > (sampling ? 2048 : 4096) || n < 0 || n > 512 || pending < 0 || pending > n)
    return -2;
  for (int i = 0; i < n; ++i) {
    int slot = slots[i];
    Tree &t = batch->trees[slot];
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
