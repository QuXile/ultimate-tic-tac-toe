#pragma once

// 每个节点的价值属于该节点的行棋方。只有真实结算与所有应手的证明可以锁定胜负。
namespace puct {
constexpr int unknown = 2;

// 离线树把统计放在节点内。网页树只给实际展开过的局面保存统计和子节点范围。
struct Inline {
  template<class N> N *operator()(N &node) const { return &node; }
};

template<class Node, class Real, class Lookup = Inline>
int select(const Node *nodes, int id, Real exploration, Lookup lookup = {}) {
  const Node &p = nodes[id];
  const auto &parent = *lookup(p);
  const bool uniform = nodes[parent.first].prior < 0;
  if (uniform && p.n <= parent.len) return parent.first + p.n - 1;
  const Real scale = exploration * Real(__builtin_sqrt(double(p.n)));
  Real best = -1e10;
  int next = -1;
  for (int i = parent.first; i < parent.first + parent.len; ++i) {
    const Node &child = nodes[i];
    if (child.proof != unknown) continue;
    const Real prior = uniform ? Real(1) / parent.len : child.prior;
    const Real score = (child.n ? -lookup(child)->sum / child.n : 0) + scale * prior / (1 + child.n);
    if (score > best) { best = score; next = i; }
  }
  return next;
}

template<bool TrackDraw = false, class Node, class Real, class Lookup = Inline>
void backup(Node *nodes, const int *path, int depth, Real value, Real draw = 0, Lookup lookup = {}) {
  for (int k = depth; k >= 0; --k) {
    Node &p = nodes[path[k]];
    auto *stats = lookup(p);
    if (k < depth && nodes[path[k + 1]].proof != unknown) {
      if (nodes[path[k + 1]].proof == -1) p.proof = 1;
      else {
        p.proof = -1;
        for (int i = stats->first; i < stats->first + stats->len; ++i) {
          if (nodes[i].proof == unknown) { p.proof = unknown; break; }
          if (!nodes[i].proof) p.proof = 0;
        }
      }
    }
    if (p.proof != unknown) {
      value = p.proof;
      draw = p.proof == 0;
    }
    ++p.n;
    if (stats) {
      stats->sum += value;
      if constexpr (TrackDraw) stats->draws += draw;
    }
    value = -value;
  }
}

template<class Node, class Exp>
void priors(Node *children, int count, const int *moves, const float *logits, Exp exp) {
  using Real = decltype(children->prior);
  Real high = logits[moves[0]], sum = 0;
  for (int i = 1; i < count; ++i) if (logits[moves[i]] > high) high = logits[moves[i]];
  for (int i = 0; i < count; ++i) {
    children[i].move = moves[i];
    sum += children[i].prior = exp(logits[moves[i]] - high);
  }
  for (int i = 0; i < count; ++i) children[i].prior /= sum;
}

template<class Node> bool eligible(const Node &root, const Node &child) {
  return root.proof == unknown ? child.proof != 1 : child.proof == -root.proof;
}

// 已证和的分支不再增加访问次数。温度为零时，若访问最多的一着仍未证且
// 本方预计得分不足 1/4（离负更近），改选已证和着。子节点的累计价值属于对方。
template<class Node, class Lookup = Inline>
int decision(const Node *nodes, int index, Lookup lookup = {}) {
  const Node *chosen = nodes + index;
  if (chosen->proof != unknown || !chosen->n || 2 * lookup(*chosen)->sum <= chosen->n) return chosen->move;
  const auto &root = *lookup(nodes[0]);
  for (int i = root.first; i < root.first + root.len; ++i) {
    const auto &c = nodes[i];
    if (c.proof != 0) continue;
    if (chosen->proof != 0 || c.n > chosen->n || (c.n == chosen->n && c.prior > chosen->prior)) chosen = &c;
  }
  return chosen->move;
}
}
