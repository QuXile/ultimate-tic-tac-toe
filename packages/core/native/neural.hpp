#include "puct.hpp"

namespace neural {
struct Node {
  double prior;
  uint16_t n;
  int16_t move, slot, proof;
};
static_assert(sizeof(Node) == SLOT);
struct Branch {
  double sum, draws;
  int first, len;
};
static Branch *branches;
static Branch *stats(const Node &p) { return p.slot < 0 ? nullptr : branches + p.slot; }
static Node *nodes;
static int used, depth, path[MOVES + 1], expanded, offset;
static Rng rng{0};
static int moves[MOVES];
static float policy[MOVES];

static bool allocate(int count) {
  // 推理每次都要读写 Wasm 内存。大树分批预留，避免频繁扩容使宿主视图失效。
  const int base = ((expanded + 1) * sizeof(Branch) + SLOT - 1) / SLOT;
  const int next = base > offset ? max(64, max(base, offset * 2)) : offset;
  const int slots = next + used + count;
  if (!reserve(slots, min(slots / 4, 4 * 1024 * 1024 / SLOT))) return false;
  branches = reinterpret_cast<Branch *>(storage);
  nodes = reinterpret_cast<Node *>(storage) + next;
  if (next != offset) {
    if (used) __builtin_memmove(nodes, storage + offset * SLOT, used * SLOT);
    offset = next;
  }
  for (int i = used; i < used + count; ++i) {
    nodes[i] = {0, 0, 0, -1, puct::unknown};
  }
  used += count;
  return true;
}

static int select(double exploration) {
  depth = 0;
  int id = 0;
  for (;;) {
    const int child = puct::select(nodes, id, exploration, stats);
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
    const Branch parent = *stats(nodes[id]);
    id = -1;
    for (int i = parent.first; i < parent.first + parent.len; ++i)
      if (nodes[i].move == (moves & 1023) - 1) { id = i; break; }
    if (id < 0 || !stats(nodes[id])) return false;
  }
  int index[MAX_VISITS];
  memset(index, -1, expanded * sizeof(int));
  nodes[0] = nodes[id];
  index[nodes[0].slot] = 0;
  int keep = 0;
  used = 1;
  for (int slot = nodes[0].slot; slot < expanded; ++slot) if (index[slot] >= 0) {
    Node &p = nodes[index[slot]];
    branches[keep] = branches[slot];
    Branch &info = branches[keep];
    __builtin_memmove(nodes + used, nodes + info.first, info.len * sizeof(Node));
    info.first = used;
    p.slot = keep;
    remap[2 + keep++] = slot;
    for (int i = 0; i < info.len; ++i, ++used)
      if (nodes[used].slot >= 0) index[nodes[used].slot] = used;
  }
  remap[0] = nodes[0].n;
  remap[1] = expanded = keep;
  return true;
}

static int start(u32 seed, int history, double exploration, int limit) {
  rng = Rng{seed};
  depth = 0;
  if (history && expanded && expanded <= MAX_VISITS && resume(history)) {
    if (nodes[0].n >= limit || nodes[0].proof != puct::unknown || branches[0].len == 1) return -1;
    return select(exploration);
  }
  used = expanded = offset = 0;
  return allocate(1) ? -3 : -2;
}

// 宿主仅保留展开过的不可变局面。返回父局面序号及走法，新叶子只走一步。
static int visit(int count, bool hasPrior, double value, double draw, double exploration, bool more, bool evaluate) {
  // 负数表示候选全是一手胜，根仍需保留胜着供选点。
  const bool won = count < 0;
  if (won) count = depth ? 0 : -count;
  if (count && (expanded >= MAX_VISITS || !allocate(count))) return -2;
  Node &leaf = nodes[path[depth]];
  if (!count) {
    leaf.proof = won ? 1 : int(value);
    leaf.slot = won ? -2 : -1; // 负数不占用局面槽。−1 已终局，−2 还差一手。
  } else {
    leaf.slot = expanded++;
    branches[leaf.slot] = {0, 0, used - count, count};
    Node *children = nodes + used - count;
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
  puct::backup<true>(nodes, path, depth, value, draw, stats);
  if (!more || nodes[0].proof != puct::unknown || (!evaluate && branches[0].len == 1)) return -1;
  return select(exploration);
}

// 已证和棋的每个保和子节点也已证和。胜局的其他应手可能尚未展开，只能给出上界。
static Span distance(const Node &parent, int depth) {
  Span best;
  bool seen = false;
  const auto &info = *stats(parent);
  for (int i = info.first; i < info.first + info.len; ++i) {
    const Node &child = nodes[i];
    if (child.proof == puct::unknown) { best.least = 1; continue; }
    if (child.proof != -parent.proof) continue;
    if (!parent.proof) {
      if (child.slot >= 0) distance(child, depth + 1);
      else proofs[0].mark(depth + 1);
      continue;
    }
    const Span d = child.slot >= 0 ? distance(child, depth + 1).next() : Span(-child.slot);
    if (parent.proof > 0) {
      if (!best.least || d.least < best.least) best.least = d.least;
      if (!best.most || d.most < best.most) best.most = d.most;
    } else if (seen) best.longest(d);
    else best = d;
    seen = true;
  }
  return best;
}

static double result[6];
static double *read() {
  const Node &root = nodes[0];
  const bool proven = root.proof != puct::unknown;
  result[1] = root.n;
  result[2] = proven;
  result[3] = proven ? root.proof : branches[0].sum / root.n;
  result[4] = proven ? root.proof == 0 : branches[0].draws / root.n;
  result[5] = rng.seed;
  return result;
}

static double *finish(double temperature) {
  const Node &root = nodes[0];
  int ids[MOVES], n = 0;
  double ranks[MOVES];
  bool positive = false;
  const auto &info = branches[0];
  for (int i = info.first; i < info.first + info.len; ++i) {
    const auto &c = nodes[i];
    if (!puct::eligible(root, c)) continue;
    ids[n] = i;
    const double mean = c.slot < 0 ? c.proof : stats(c)->sum / c.n;
    ranks[n] = c.n + (c.prior >= 0 ? .5 * c.prior : c.n ? (1 - mean) * .25 : 0);
    positive |= ranks[n++] > 0;
  }
  if (temperature > 0 && positive) for (int i = 0; i < n; ++i) ranks[i] = logarithm(ranks[i]);
  const int selected = ids[choose(ranks, n, temperature, rng)];
  result[0] = temperature > 0 ? nodes[selected].move : puct::decision(nodes, selected, stats);
  return read();
}
}
