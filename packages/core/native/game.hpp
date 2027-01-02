#ifdef __wasm__
using uint8_t = unsigned char;
using int8_t = signed char;
using int16_t = short;
using uint16_t = unsigned short;
using uint32_t = unsigned;
using uint64_t = unsigned long long;
static inline int max(int a, int b) { return a > b ? a : b; }
static inline int min(int a, int b) { return a < b ? a : b; }
static inline int abs(int v) { return __builtin_abs(v); }
#define memset __builtin_memset
extern "C" double exponential(double) __attribute__((import_module("env"), import_name("exp")));
extern "C" double logarithm(double) __attribute__((import_module("env"), import_name("log")));
extern "C" int checkTime() __attribute__((import_module("env"), import_name("check")));
#else
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cstdlib>
using std::max;
using std::min;
static inline double exponential(double n) { return std::exp(n); }
static inline double logarithm(double n) { return std::log(n); }
// 原生采集固定搜索量，时限和取消由网页及房间线程提供。
static constexpr bool checkTime() { return false; }
#endif

using u32 = uint32_t;
using u64 = uint64_t;
static inline int pop(u32 x) { return __builtin_popcount(x); }
static inline int first(u32 x) { return __builtin_ctz(x); }

static constexpr int BOARDS = 25, MOVES = BOARDS * BOARDS;
static constexpr int MATE = 1000000, INF = 2000000;
enum Job { Minimax, Mcts, Policy, Estimate, Random, Label };
enum Kernel { Standard, Scoring, General, LeadRollout }; // LeadRollout 供争宫求解使用，不累计步数。
enum ProofFeature { MacroProof = 1, PointProof = 2, CrossOrder = 4, Transpositions = 8, CrossBits = 16 };
enum MctsFeature {
  LocalTactics = 1, FreeClaim = 2, ClaimPrior = 4, LeadPlay = 8, ScoreMargin = 16,
  Adaptive = 32, StandardRollout = 64, PointRollout = 128, CrossRollout = 256,
  FilterReplies = 512, RootPrior = 1024,
};
enum Restriction { Never, Line, AnyStuck, BothStuck, OwnLine, OtherLine, BothLines, OwnStuck, Owned, RivalOwned };
enum Ownership { First, Last, Lead, Cancel, NoOwner };
enum Metric { None, Score, Territory, Lines, Spanning, Fewer, Earlier, Macro };
enum EndReason { Playing, Victory, Exhausted, Unavailable, MoveLimit, AllOwned };
enum RuleProfile { LinePlay = 1, ClaimPlay, PointsPlay, CrossPlay, ExclusivePlay, CombinedPlay };
static constexpr int Race = Territory | (Earlier << 4), ByMoves = Score | (Fewer << 4);

// 规则、网页搜索和本机采集共用同一份输入。只跨边界传一次局面，候选在内核生成。
struct Request {
  int cols, rows, k, ban[2], end, owner, macroK, crossK;
  int macroWin, target, goalScore, goalLocal, goalCross, limit, allOwned, ranking, fallback;
  int localWeight, crossWeight, boardWeight, macroWeight;
  int ply, side, next, open[2], last, outcome, scores[2], local[2], spanning[2];
  Job job;
  int work;
  u32 seed;
  int cap;
  int strategy; // 0 是通用随机模拟。专用实现必须与生效规则的结构相符。
  int routes[BOARDS], owners[BOARDS], opening[BOARDS], marks[MOVES];
  bool classic() const { return strategy == 0 && job != Minimax; }
  bool both(Restriction rule) const { return ban[0] == rule && ban[1] == rule; }
  int size() const { return cols * rows; }
  // 只在计分、即时胜负和终局次序都等价时才允许使用精简状态。
  RuleProfile profile() const {
    if (limit || allOwned || goalScore || goalLocal || goalCross || boardWeight || macroWeight) return CombinedPlay;
    if (owner == NoOwner && !macroWin && !target && localWeight == 1 && (ranking == Score || ranking == ByMoves)) {
      if (!crossK) return both(OtherLine) ? ExclusivePlay : PointsPlay;
      if (crossK == k && crossWeight == 1) return CrossPlay;
    }
    if (owner != NoOwner && (macroWin != !!target) && (!macroWin || macroK == k) &&
        !localWeight && !crossK && fallback == 3 && (!ranking || ranking == Territory || ranking == Race))
      return target ? ClaimPlay : LinePlay;
    return CombinedPlay;
  }

  bool identity() const {
    for (int i = 0; i < size(); ++i) if (routes[i] != i) return false;
    return true;
  }

  bool lineLead(RuleProfile kind) const {
    return kind == LinePlay && owner == Lead && both(Never) && !end && ranking == Territory &&
      cols == 3 && rows == 3 && k == 3 && identity();
  }

  Kernel kernel(RuleProfile kind) const {
    if (cols != 3 || rows != 3 || k != 3 || !identity()) return General;
    if (kind == PointsPlay && both(Never) && end && ranking == ByMoves && fallback == 3) return Scoring;
    if (kind == LinePlay && both(Line) && !end && owner == First && !ranking) return Standard;
    return General;
  }

  bool fastCross(RuleProfile kind) const {
    return kind == CrossPlay && cols == 3 && rows == 3 && k == 3 && end && both(Never) && identity();
  }

  // 不读取首步掩码。宫间的快速模拟还支持其他终局次序，Minimax 估值仅支持正式玩法。
  bool supportsMinimax(RuleProfile kind) const {
    return kernel(kind) != General || lineLead(kind) || (fastCross(kind) && ranking == ByMoves && fallback == 3);
  }

  // 设置预览和实际搜索共用。快速估算要保留胜和负频率，分差只影响逐手选点。
  int mctsFeatures(RuleProfile kind, bool estimate, bool capped = false) const {
    const bool scoring = kind == PointsPlay || kind == CrossPlay || kind == ExclusivePlay;
    int flags = FilterReplies;
    if (estimate) flags |= Adaptive;
    else if (scoring) flags |= ScoreMargin;
    if (k >= 4 || size() > (crossK ? 9 : 16)) flags |= RootPrior;
    if (target || (kind == CombinedPlay && (macroWin || (boardWeight && (goalScore || (ranking & 15) == Score)))))
      flags |= ClaimPrior;
    if (!end && (macroWin || target)) flags |= FreeClaim;
    if (macroWin || target || !crossK || k < max(rows, cols)) flags |= LocalTactics;
    if (lineLead(kind)) flags |= LeadPlay;
    if (!capped) {
      const Kernel path = kernel(kind);
      if (fastCross(kind)) flags |= CrossRollout;
      else if (path == Scoring) flags |= PointRollout;
      else if (path == Standard) flags |= StandardRollout;
    }
    return flags;
  }

  // 大棋盘只编码起始局面中仍可能落子的空格。双方都已禁落的宫不会再打开。
  bool fitsTable() const {
    if (size() <= 9) return true;
    int empty = 0;
    for (int bits = open[0] | open[1]; bits; bits &= bits - 1) {
      const auto *board = marks + first(bits) * size();
      for (int c = 0; c < size(); ++c) if (!board[c] && ++empty > 32) return false;
    }
    return true;
  }

  // 精确证明只依赖实际局面和预算，不读取棋手或估算的启发策略。
  int proofFeatures(int nodes) const {
    const auto kind = profile();
    int flags = nodes >= 4096 && fitsTable() ? Transpositions : 0;
    if (kind == LinePlay && owner == First && both(Line) && !ranking) flags |= MacroProof;
    if (end && both(Never) && identity()) {
      if (kind == PointsPlay) flags |= PointProof;
      if (kind == CrossPlay) flags |= CrossOrder;
    }
    if (size() == 9 && k == 3 && crossK == k && !goalCross && !(goalScore && crossWeight)) flags |= CrossBits;
    return flags;
  }

  bool valid() const {
    return cols >= 2 && cols <= 5 && rows >= 2 && rows <= 5 && k >= 2 && k <= min(cols, rows)
      && macroK >= 2 && macroK <= min(cols, rows) && (!crossK || (crossK >= 2 && crossK <= 5));
  }
};
static_assert(sizeof(Request) == (40 + 3 * BOARDS + MOVES) * 4);
static Request request;

struct Rng {
  static constexpr u32 stride = 0x6d2b79f5;
  static u32 next(u32 seed) {
    const u32 a = seed + stride;
    u32 t = (a ^ (a >> 15)) * (a | 1);
    t ^= t + (t ^ (t >> 7)) * (t | 61);
    return t ^ (t >> 14);
  }

  // 每次抽取都推进一次。提前算好下一项，当前落点只需乘上候选数。
  u32 seed, draw = next(seed);
  u32 advance() {
    const u32 current = draw;
    seed += stride;
    draw = next(seed);
    return current;
  }
  int sample(u32 n) { return (u64(advance()) * n) >> 32; }
  double uniform() { return advance() / 4294967296.0; }
};

// 宫号与格号各占五位。搜索树反复沿边走时无需按棋盘尺寸做除法。
struct Move {
  int board, cell;
  int pack() const { return (board << 5) | cell; }
  static Move unpack(int code) { return {code >> 5, code & 31}; }
};

#include "geometry.hpp"
#include "position.hpp"
#include "legal.hpp"
