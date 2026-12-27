#pragma once

// 每个节点的价值属于该节点的行棋方。只有真实结算与所有应手的证明可以锁定胜负。
namespace puct {
constexpr int unknown = 2;

template<class Node, class Real> int select(const Node *nodes, int id, Real exploration) {
  const Node &p = nodes[id];
  const bool uniform = nodes[p.first].prior < 0;
  if (uniform && p.n <= p.len) return p.first + p.n - 1;
  const Real scale = exploration * Real(__builtin_sqrt(double(p.n)));
  Real best = -1e10;
  int next = -1;
  for (int i = p.first; i < p.first + p.len; ++i) {
    const Node &child = nodes[i];
    if (child.proof != unknown) continue;
    const Real prior = uniform ? Real(1) / p.len : child.prior;
    const Real score = (child.n ? -child.sum / child.n : 0) + scale * prior / (1 + child.n);
    if (score > best) { best = score; next = i; }
  }
  return next;
}

template<bool TrackDraw = false, class Node, class Real>
void backup(Node *nodes, const int *path, int depth, Real value, Real draw = 0) {
  for (int k = depth; k >= 0; --k) {
    Node &p = nodes[path[k]];
    if (k < depth && nodes[path[k + 1]].proof != unknown) {
      if (nodes[path[k + 1]].proof == -1) p.proof = 1;
      else {
        p.proof = -1;
        for (int i = p.first; i < p.first + p.len; ++i) {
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
    p.sum += value;
    if constexpr (TrackDraw) p.draws += draw;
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
}
