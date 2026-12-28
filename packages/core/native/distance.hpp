// 步数从候选本手开始。0 表示这一端还没有证据，不能拿搜索深度或实战长度代替。
struct Span {
  int16_t least, most;
  constexpr Span(int n = 0) : least(n), most(n) {}
  constexpr Span(int a, int b) : least(a), most(b) {}
  bool exact() const { return least && least == most; }
  Span next() const { return {least ? least + 1 : 2, most ? most + 1 : 0}; }

  // 都是败着，取能拖延最久的应手。任一上界未知，总上界也未知。
  void longest(Span b) {
    least = max(least, b.least);
    most = most && b.most ? max(most, b.most) : 0;
  }
};

constexpr int WORDS = (MOVES + 31) / 32;

// 不连续的保和距离用集合表示。与网页跨边界传递，无需为每个搜索节点分配集合。
struct StepProof {
  int least, most, complete;
  u32 draws[WORDS];

  void mark(int n) { draws[(n - 1) / 32] |= 1u << ((n - 1) & 31); }
  void narrow(Span d) {
    least = max(least, int(d.least));
    if (d.most && (!most || d.most < most)) most = d.most;
  }
};
static_assert(sizeof(StepProof) == (3 + WORDS) * 4);
static StepProof proofs[MOVES];
