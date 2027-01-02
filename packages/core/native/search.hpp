#include "game.hpp"
#include "distance.hpp"

struct Reply {
  int visits;
  u32 nodes, seed;
  int proof, firstWins, secondWins, draws;
  u32 plies, high;
  int timedOut;
  int count, kernel, pick, selected, reused;
  int children[MOVES][4];
};
static_assert(sizeof(Reply) == (15 + 4 * MOVES) * 4);
static Reply reply;
static int continuation;
static int mctsFlags;

// 同一线程一次只跑一项搜索。置换表和搜索树共用按需扩容的空间。
static constexpr int SLOT = 16;
static int capacity;
#ifdef __wasm__
extern "C" unsigned char __heap_base[];
static unsigned char *const storage = __heap_base;
#else
static unsigned char *storage;
#endif
// 搜索树在公共工作区的开头存放查表数据。借给其他算法时同时作废上次的树。
static int cachedVisits, previousEnd;
static bool reserveSlots(int count, int extra = 0) {
  if (count <= capacity) return true;
#ifdef __wasm__
  const int base = int(reinterpret_cast<unsigned>(storage));
  const int pages = __builtin_wasm_memory_size(0);
  const int need = (base + (count + extra) * SLOT + 65535) >> 16;
  if (need > pages && int(__builtin_wasm_memory_grow(0, need - pages)) == -1) return false;
  capacity = (max(need, pages) * 65536 - base) / SLOT;
#else
  (void)extra;
  const int size = max(max(32768, count), capacity + capacity / 2);
  auto *next = static_cast<unsigned char *>(std::realloc(storage, size_t(size) * SLOT));
  if (!next) return false;
  storage = next;
  capacity = size;
#endif
  return true;
}

static bool reserve(int count, int extra = 0) {
  cachedVisits = previousEnd = 0;
  return reserveSlots(count, extra);
}

static int interval, countdown;
static bool expired(int work = 1) {
  if (reply.timedOut) return true;
  if (!interval) return false;
  if ((countdown -= work) > 0) return false;
  countdown = interval;
  return (reply.timedOut = checkTime()) != 0;
}

#include "root.hpp"
#include "evaluation.hpp"
#include "minimax.hpp"
#include "mcts.hpp"
#include "standard.hpp"
#include "scoring.hpp"
#include "general_minimax.hpp"
#include "general_mcts.hpp"
#include "driver.hpp"
