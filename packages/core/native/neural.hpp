#include "puct.hpp"

namespace neural {
struct Node {
  double prior, sum, draws;
  int n, first;
  int16_t len, move, slot, proof;
};
static Node *nodes;
static int used, depth, path[MOVES + 1], expanded;
static Rng rng{0};
static int moves[MOVES];
static float policy[MOVES];

static bool allocate(int count) {
  // 推理每次都要读写 Wasm 内存。大树分批预留，避免频繁扩容使宿主视图失效。
  const int slots = (used + count) * sizeof(Node) / SLOT + 1;
  if (slots > capacity && !reserve(slots + min(slots / 4, 4 * 1024 * 1024 / SLOT))) return false;
  nodes = reinterpret_cast<Node *>(storage);
  for (int i = used; i < used + count; ++i) {
    nodes[i] = {};
    nodes[i].proof = puct::unknown;
  }
  used += count;
  return true;
}

static int select(double exploration) {
  depth = 0;
  int id = 0;
  for (;;) {
    const int child = puct::select(nodes, id, exploration);
    path[++depth] = child;
    if (!nodes[child].n) return (nodes[id].slot << 10) | nodes[child].move;
    id = child;
  }
}

static constexpr int MAX_VISITS = 16384;
static int remap[MAX_VISITS + 2];

// 按展开顺序向前压紧，未读取的子节点一定在写入区之后。宿主用同一顺序缩减局面数组。
static bool resume(int moves) {
  int id = 0;
  for (; moves; moves >>= 10) {
    const Node parent = nodes[id];
    id = -1;
    for (int i = parent.first; i < parent.first + parent.len; ++i)
      if (nodes[i].move == (moves & 1023) - 1) { id = i; break; }
    if (id < 0 || !nodes[id].len) return false;
  }
  int index[MAX_VISITS];
  memset(index, -1, expanded * sizeof(int));
  nodes[0] = nodes[id];
  index[nodes[0].slot] = 0;
  int keep = 0;
  used = 1;
  for (int slot = nodes[0].slot; slot < expanded; ++slot) if (index[slot] >= 0) {
    Node &p = nodes[index[slot]];
    __builtin_memmove(nodes + used, nodes + p.first, p.len * sizeof(Node));
    p.first = used;
    p.slot = keep;
    remap[2 + keep++] = slot;
    for (int i = 0; i < p.len; ++i, ++used)
      if (nodes[used].len) index[nodes[used].slot] = used;
  }
  remap[0] = nodes[0].n;
  remap[1] = expanded = keep;
  return true;
}

static int start(u32 seed, int history, double exploration, int limit) {
  rng = Rng{seed};
  depth = 0;
  if (history && expanded <= MAX_VISITS && resume(history)) {
    if (nodes[0].n >= limit || nodes[0].proof != puct::unknown || nodes[0].len == 1) return -1;
    return select(exploration);
  }
  used = expanded = 0;
  return allocate(1) ? -3 : -2;
}

// 宿主仅保留展开过的不可变局面。返回父局面序号及走法，新叶子只走一步。
static int visit(int count, bool hasPrior, double value, double draw, double exploration, bool more, bool evaluate) {
  // 负数表示候选全是一手胜，根仍需保留胜着供选点。
  const bool won = count < 0;
  if (won) count = depth ? 0 : -count;
  if (count && !allocate(count)) return -2;
  Node &leaf = nodes[path[depth]];
  if (!count) {
    leaf.proof = won ? 1 : int(value);
    leaf.slot = won; // 叶子不占用局面槽，记录离真正终局还剩 0 或 1 手。
  } else {
    leaf.slot = expanded++;
    leaf.len = count;
    leaf.first = used - count;
    Node *children = nodes + leaf.first;
    if (hasPrior) puct::priors(children, count, moves, policy, exponential);
    else for (int i = count - 1; i >= 0; --i) {
      const int j = i ? rng.sample(i + 1) : 0;
      children[i].move = moves[j];
      children[i].prior = -1;
      moves[j] = moves[i];
    }
    if (won) {
      leaf.proof = 1;
      for (int i = 0; i < count; ++i) children[i].proof = -1;
    }
  }
  puct::backup<true>(nodes, path, depth, value, draw);
  if (!more || nodes[0].proof != puct::unknown || (!evaluate && nodes[0].len == 1)) return -1;
  return select(exploration);
}

// 只沿已证最优应手取步数。攻防筛掉的必败着至多撑两手，保留的安全着若仍必负，至少能撑三手。
static int distance(const Node &parent) {
  int best = 0;
  for (int i = parent.first; i < parent.first + parent.len; ++i) {
    const Node &child = nodes[i];
    if (child.proof == puct::unknown) return 0;
    if (child.proof != -parent.proof) continue;
    int d = child.len ? distance(child) : child.slot;
    if (child.len && d <= 0) return d;
    ++d;
    if (!parent.proof && best && best != d) return -1;
    best = parent.proof > 0 && best ? min(best, d) : max(best, d);
  }
  return best;
}

static double result[7];
static double *read() {
  const Node &root = nodes[0];
  const bool proven = root.proof != puct::unknown;
  result[1] = root.n;
  result[2] = proven;
  result[3] = proven ? root.proof : root.sum / root.n;
  result[4] = proven ? root.proof == 0 : root.draws / root.n;
  result[5] = rng.seed;
  result[6] = proven ? distance(root) : 0;
  return result;
}

static double *finish(double temperature) {
  const Node &root = nodes[0];
  int ids[MOVES], n = 0;
  double ranks[MOVES];
  bool positive = false;
  for (int i = root.first; i < root.first + root.len; ++i) {
    const auto &c = nodes[i];
    if (!puct::eligible(root, c)) continue;
    ids[n] = c.move;
    ranks[n] = c.n + (c.prior >= 0 ? .5 * c.prior : c.n ? (1 - c.sum / c.n) * .25 : 0);
    positive |= ranks[n++] > 0;
  }
  if (temperature > 0 && positive) for (int i = 0; i < n; ++i) ranks[i] = logarithm(ranks[i]);
  result[0] = ids[choose(ranks, n, temperature, rng)];
  return read();
}
}
