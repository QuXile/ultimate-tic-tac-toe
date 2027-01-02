#include <wasm_simd128.h>
#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
using V = float __attribute__((vector_size(16)));
// 图网络的行数向上补为偶数。指引网络只对 81 个格传播消息。
static constexpr int N = 172, K = 64, C = 81, F = 40;
using Row = float[K];

template<int W> struct Norm {
  float scale[W], bias[W];
  void run(const float *in, float *out) const {
    V sum{}, sq{};
    for (int i = 0; i < W; i += 4) {
      const V x = (V)wasm_v128_load(in + i);
      sum += x;
      sq += x*x;
    }
    const float mean = (sum[0] + sum[1] + sum[2] + sum[3]) / W;
    const float var = (sq[0] + sq[1] + sq[2] + sq[3]) / W - mean * mean;
    const float r = 1.f / __builtin_sqrtf(var + 1e-5f);
    for (int i = 0; i < W; ++i) out[i] = (in[i] - mean) * r * scale[i] + bias[i];
  }
};

// 每次用一块权重更新 2 行 × 16 列。模型载入时按内层循环的顺序重排一次。
template<int W, int H> struct Matrix {
  static_assert(H % 16 == 0);
  float blocks[H/16][W][16];
  // 每个模型只打包一次，按矩阵形状复用，避免为每种规则展开整套复制循环。
  __attribute__((noinline, minsize)) void pack() {
    float original[W][H];
    __builtin_memcpy(original, blocks, sizeof(original));
    for (int b = 0; b < H/16; ++b) for (int k = 0; k < W; ++k)
      __builtin_memcpy(blocks[b][k], original[k] + 16*b, 16*sizeof(float));
  }
};

struct Layer {
  Norm<K> norm;
  Matrix<K,K> message, update[2];
  Row bias[2];
  Matrix<K,K> project;
  Row add;
};

struct Model {
  float relation[10][5][4];
  Row project[F], bias;
  Layer layers[5];
  Norm<4*K> valueNorm;
  Row valueWeight[4*K], valueBias;
  float wdl[K][3], offset[3];
  Norm<4*K> policyNorm;
  Matrix<4*K,K> policy;
  Row policyBias;
  Matrix<K,32> hidden;
  float hiddenBias[32], score[32];
};
static_assert(sizeof(Model) == 122571 * 4);

// 指引网络。每个格既是本宫的一步，也是指向目标宫的一条边。
template<int D> struct RouteLayer {
  Norm<D> norm;
  Matrix<D,2*D> pair;
  float pairBias[2*D];
  Matrix<3*D,D> board;
  float boardBias[D];
  Matrix<D,2*D> send;
  float sendBias[2*D];
  Matrix<D,D> mix;
  float mixBias[D];
};

// 规则只决定输入特征。相同宽度的指引网络复用逐层传播和两个输出头。
template<int D> struct RouteHeads {
  Norm<4*D> valueNorm;
  float valueWeight[4*D][2*D], valueBias[2*D], wdl[2*D][3], offset[3];
  Norm<D> policyNorm;
  Matrix<D,D> hidden;
  float hiddenBias[D], score[D];
};

template<int D, int L, int Channels = 32> struct RouteModel {
  float lines[8][9];
  Matrix<Channels,D> project;
  float bias[D];
  RouteLayer<D> layers[L];
  RouteHeads<D> heads;

  void pack() {
    project.pack();
    for (auto &p : layers) {
      p.pair.pack();
      p.board.pack();
      p.send.pack();
      p.mix.pack();
    }
    heads.hidden.pack();
  }
};

static union {
  Model model;
  RouteModel<64,5> full;
  RouteModel<64,5,48> cross;
  RouteModel<64,5,64> lead;
  RouteModel<48,4> light;
  RouteModel<64,5,72> standard;
  RouteModel<48,5,72> standardLight;
};
static_assert(sizeof(full) == (206659 + 72) * 4);
static_assert(sizeof(cross) == (207683 + 72) * 4);
static_assert(sizeof(light) == (98547 + 72) * 4);
static_assert(sizeof(standard) == (209219 + 72) * 4);
static_assert(sizeof(standardLight) == (119283 + 72) * 4);
static_assert(sizeof(lead) == (208707 + 72) * 4);
enum Kernel { Graph, LocalFull, LocalLight, StandardFull, StandardLight, Cross, Lead };
static Kernel kernel;

struct Edge { int source, dest, type; };
static Edge edges[1686];
static float input[315][F], output[C+3];

EXPORT(weights) void *weights() { return &model; }
EXPORT(links) Edge *links() { return edges; }
EXPORT(features) float *features() { return input[0]; }

EXPORT(pack) void pack(int kind) {
  kernel = Kernel(kind);
  if (kernel == LocalFull) return full.pack();
  if (kernel == LocalLight) return light.pack();
  if (kernel == Cross) return cross.pack();
  if (kernel == Lead) return lead.pack();
  if (kernel == StandardFull) return standard.pack();
  if (kernel == StandardLight) return standardLight.pack();
  for (auto &p : model.layers) {
    p.message.pack();
    p.update[0].pack();
    p.update[1].pack();
    p.project.pack();
  }
  model.policy.pack();
  model.hidden.pack();
}

// 块尾补齐的空行不参与消息传递。
template<int W, int H>
static void dense(int size, const float (*src)[W], const Matrix<W,H> &w, const float *bias, float (*dst)[H]) {
  for (int j = 0; j < H; j += 16) for (int i = 0; i < size; i += 2) {
    // 奇数行时复用末行输入。额外的输出写到调用方预留的填充行。
    const int second = i + 1 < size ? i + 1 : i;
    V acc[2][4];
    #pragma clang loop unroll(full)
    for (int row = 0; row < 2; ++row)
      for (int l = 0; l < 4; ++l)
        acc[row][l] = bias ? (V)wasm_v128_load(bias+j+l*4) : V{};
    #pragma clang loop unroll(disable)
    for (int k = 0; k < W; ++k) {
      #pragma clang loop unroll(full)
      for (int l = 0; l < 4; ++l) {
        const V v = (V)wasm_v128_load(w.blocks[j/16][k]+l*4);
        #pragma clang loop unroll(full)
        for (int row = 0; row < 2; ++row) acc[row][l] += src[row ? second : i][k]*v;
      }
    }
    #pragma clang loop unroll(full)
    for (int row = 0; row < 2; ++row)
      for (int l = 0; l < 4; ++l)
        wasm_v128_store(dst[i+row]+j+l*4, (v128_t)acc[row][l]);
  }
}

// 在 [-ln2/2, ln2/2] 内计算 exp，避免每个激活值都跨到宿主调用一次 Math.exp。
template<int W>
static void activate(float (*rows)[W], int n) {
  for (int i = 0; i < n; ++i) for (int j = 0; j < W; j += 4) {
    const V x = (V)wasm_v128_load(rows[i] + j);
    const V a = (V)wasm_f32x4_pmax(wasm_f32x4_splat(-80.f), wasm_f32x4_pmin(wasm_f32x4_splat(80.f), (v128_t)-x));
    const V k = (V)wasm_f32x4_nearest((v128_t)(a * 1.44269504f));
    const V r = a - k * .69314718f;
    // k 是 −115 到 115 的整数。加 2²³ 后，尾数低位正好是 k + 127，左移到指数位得到 2^k。
    const V b = (V)wasm_i32x4_shl((v128_t)(k + (8388608.f + 127.f)), 23);
    const V p = 1.f + r * (1.f + r * (.5f + r * (1.f/6 + r * (1.f/24 + r * (1.f/120 + r * (1.f/720))))));
    wasm_v128_store(rows[i] + j, (v128_t)(x / (1.f + b * p)));
  }
}

static bool same(const Row &a, const Row &b) {
  for (int k = 0; k < K; k += 4)
    if (wasm_v128_any_true(wasm_v128_xor(wasm_v128_load(a+k), wasm_v128_load(b+k)))) return false;
  return true;
}

// 仅合并上一层特征相同且收到的消息逐位一致的节点。相同的哈希值仍要核对整行。
static int compact(int n, Row *rows, int *ids, int *parent, const int *keep = nullptr) {
  int slots[512]{}, count = 0;
  for (int row = 0; row < n; ++row) {
    const int i = keep ? keep[row] : row;
    unsigned bits;
    __builtin_memcpy(&bits, rows[i], 4);
    int h = ((bits + ids[i] * 1000003u) * 2654435769u) >> 23;
    for (;; h = (h+1)&511) {
      int at = slots[h] - 1;
      if (at < 0) {
        if (count != i) __builtin_memcpy(rows[count], rows[i], sizeof(Row));
        slots[h] = count + 1;
        parent[count] = ids[i];
        ids[i] = count++;
        break;
      }
      if (parent[at] == ids[i] && same(rows[i], rows[at])) { ids[i] = at; break; }
    }
  }
  return count;
}

static __attribute__((noinline)) void encode(Row *x, int n, int e, const int *outputIds, int outputs) {
  Row z[N], msg[N], collected[N], local[N];
  for (int i = 0; i < n; ++i) {
    const float a = __builtin_fabsf(input[i][6]), b = __builtin_fabsf(input[i][7]);
    input[i][6] = a > b ? a : b;
    input[i][7] = a < b ? a : b;
    // 大部分节点只有少数非零特征。保持原列顺序，跳过零贡献。
    __builtin_memcpy(x[i], model.bias, sizeof(Row));
    for (int j = 0; j < F; ++j) if (input[i][j] != 0)
      for (int k = 0; k < K; ++k) x[i][k] += input[i][j] * model.project[j][k];
  }
  // 最后一层只需输出格、宫和全局节点。倒数第二层再多算一跳邻居。
  bool wanted[N]{}, neighbor[N]{};
  int sources[N], needed = 0;
  for (int i = 0; i < outputs; ++i) wanted[outputIds[i]] = neighbor[outputIds[i]] = true;
  for (int i = 0; i < e; ++i) if (wanted[edges[i].dest]) neighbor[edges[i].source] = true;
  for (int i = 0; i < n; ++i) if (neighbor[i]) sources[needed++] = i;
  int ids[N]{}, parent[N];
  int size = compact(n, x, ids, parent);
  Row *last = x, *next = local;
  for (int l = 0; l < 5; ++l) {
    const auto &p = model.layers[l];
    for (int i = 0; i < size; ++i) p.norm.run(last[i], z[i]);
    dense(size, z, p.message, p.bias[0], msg);
    if (l != 4) dense(size, z, p.update[0], p.bias[1], next);
    __builtin_memset(collected, 0, n * sizeof(Row));
    for (int i = 0; i < e; ++i) {
      const auto &edge = edges[i];
      if (l == 4 && !wanted[edge.dest]) continue;
      const auto *w = model.relation[edge.type][l];
      auto &from = msg[ids[edge.source]], &to = collected[edge.dest];
      for (int h = 0; h < 4; ++h) for (int k = 16*h; k < 16*h+16; ++k)
        to[k] += from[k] * w[h];
    }
    size = l == 4 ? compact(outputs, collected, ids, parent, outputIds)
         : l == 3 ? compact(needed, collected, ids, parent, sources)
                  : compact(n, collected, ids, parent);
    if (l == 4) {
      for (int i = 0; i < size; ++i) __builtin_memcpy(msg[i], z[parent[i]], sizeof(Row));
      dense(size, msg, p.update[0], p.bias[1], next);
    }
    dense(size, collected, p.update[1], nullptr, z);
    for (int i = 0; i < size; ++i) for (int k = 0; k < K; ++k) z[i][k] += next[l == 4 ? i : parent[i]][k];
    activate(z, size);
    dense(size, z, p.project, p.add, msg);
    for (int i = 0; i < size; ++i) for (int k = 0; k < K; ++k) next[i][k] = last[parent[i]][k] + msg[i][k];
    Row *previous = last;
    last = next;
    next = previous;
  }
  for (int i = 0; i < outputs; ++i) __builtin_memcpy(x[outputIds[i]], last[ids[outputIds[i]]], sizeof(Row));
}

static __attribute__((noinline)) void heads(const Row *x, int n, float value, float policy, const int *cells, int size) {
  float head[C+3][4*K], hidden[C+3][32];
  Row local[C+3];
  Row avg{}, high{}, legal{};
  int count = 0;
  for (int i = C; i < C+9; ++i) for (int k = 0; k < K; ++k) {
    avg[k] += x[i][k];
    if (i == C || high[k] < x[i][k]) high[k] = x[i][k];
  }
  for (int i = 0; i < C; ++i) if (input[i][10]) {
    ++count;
    for (int k = 0; k < K; ++k) legal[k] += x[i][k];
  }
  for (int k = 0; k < K; ++k) {
    head[0][k] = x[n-1][k];
    head[0][K+k] = avg[k]/9;
    head[0][2*K+k] = high[k];
    head[0][3*K+k] = legal[k]/(count ? count : 1);
  }
  model.valueNorm.run(head[0], head[0]);
  Row a;
  for (int k = 0; k < K; ++k) a[k] = model.valueBias[k];
  for (int j = 0; j < 4*K; ++j) for (int k = 0; k < K; ++k) a[k] += head[0][j] * model.valueWeight[j][k];
  activate(&a, 1);
  for (int i = 0; i < 3; ++i) {
    float s = model.offset[i];
    for (int k = 0; k < K; ++k) s += a[k] * model.wdl[k][i];
    output[i] = s/value;
  }
  if (!policy) return;
  for (int i = 0; i < size; ++i) {
    const int j = cells[i];
    for (int k = 0; k < K; ++k) {
      head[i][k] = x[j][k];
      head[i][K+k] = x[edges[4*j].dest][k];
      head[i][2*K+k] = x[edges[4*j+2].dest][k];
      head[i][3*K+k] = x[n-1][k];
    }
    model.policyNorm.run(head[i], head[i]);
  }
  dense(size, head, model.policy, model.policyBias, local);
  activate(local, size);
  dense(size, local, model.hidden, model.hiddenBias, hidden);
  activate(hidden, size);
  for (int i = 0; i < size; ++i) {
    float score = 0;
    for (int k = 0; k < 32; ++k) score += hidden[i][k] * model.score[k];
    output[cells[i]+3] = score / policy;
  }
}

static float maxOf(float a, float b) { return a > b ? a : b; }

template<int Channels>
static void lineFeatures(float f[][Channels], float *room, float (*made)[2] = nullptr) {
  constexpr bool cross = Channels == 48;
  constexpr int lines = cross ? 224 : 72;
  for (int i = 0; i < C; ++i) {
    auto &a = f[i];
    a[0] = input[i][8];
    a[1] = input[i][9];
    a[2] = 1 - a[0] - a[1];
    a[3] = input[i][10];
    room[i/9] += a[2];
  }
  // 图中每线三对边，前 72 条在宫内，其余跨宫。
  for (int l = 0; l < lines; ++l) {
    const auto *edge = edges + 4*C + 6*l;
    int me = 0, other = 0;
    for (int k = 0; k < 6; k += 2) {
      auto &a = f[edge[k].source];
      me += a[0] != 0;
      other += a[1] != 0;
    }
    if (made) {
      auto &b = made[edge[0].source/9];
      b[0] += me == 3; b[1] += other == 3;
    }
    static constexpr int fields[4][4] = {{9,8,6}, {7,10}, {5}};
    const int j = fields[me][other];
    if (j) for (int k = 0; k < 6; k += 2) {
      auto &a = f[edge[k].source];
      a[j] += 1;
      if constexpr (cross) if (j <= 8) a[(l < 72 ? 32 : 36) + j-5] += a[2];
    }
  }
  for (int i = 0; i < C; ++i) {
    const int b = i/9, target = edges[4*(i%9)+2].dest-C;
    auto &a = f[i];
    a[4] = b == target;
    a[5] *= a[2]; a[6] *= a[2];
  }
}

template<int Channels>
static void routeFeatures(float f[][Channels]) {
  constexpr bool cross = Channels == 48;
  constexpr int lines = cross ? 224 : 72;
  float room[9]{}, gain[9]{}, block[9]{}, sum[9][2]{}, close[9]{}, reply[9]{};
  lineFeatures(f, room);
  const float *global = input[C+9+lines];
  const float first = global[13], margin = __builtin_nearbyintf((global[34]-global[35])*lines);
  for (int i = 0; i < C; ++i) {
    const int b = i/9, target = edges[4*(i%9)+2].dest-C;
    auto &a = f[i];
    a[11] = room[b]/9;
    const float left = room[target] - a[4]*a[2];
    a[12] = left/9;
    a[13] = left == 1;
    a[14] = room[b] == 1;
    a[15] = !left && a[2];
    a[16] = a[15] && margin + a[5] > 0;
    a[17] = a[15] && margin + a[5] == 0 && !first;
    a[18] = first;
    a[19] = margin/3;
    a[20] = global[36] + global[37];
    gain[b] = maxOf(gain[b], a[5]); block[b] = maxOf(block[b], a[6]);
    sum[b][0] += a[5]; sum[b][1] += a[6];
    if (a[15]) close[b] = maxOf(close[b], a[6]+1);
    if constexpr (cross) if (!a[4]) reply[b] = maxOf(reply[b], a[6]);
  }
  for (int i = 0; i < C; ++i) {
    const int b = i/9, c = i%9;
    auto &a = f[i], &back = f[9*c+b];
    a[21] = gain[c]; a[22] = block[c]; a[23] = sum[c][0]; a[24] = sum[c][1];
    a[25] = gain[b]; a[26] = block[b];
    a[27] = back[0]; a[28] = back[1]; a[29] = back[5]; a[30] = back[6]; a[31] = maxOf(0, close[c]-1);
    if constexpr (cross) {
      const float active = a[2]-a[15];
      const float end = maxOf(close[c], a[14] && !a[4] && back[2] ? 1+back[6] : 0)*active;
      const float diff = margin+a[5]-(end-1);
      a[40] = a[5] > 1; a[41] = a[6] > 1; a[42] = a[5]*a[6];
      a[43] = (a[4] ? reply[c] : block[c])*active;
      a[44] = end > 0; a[45] = end-a[44];
      a[46] = a[44] && diff < 0; a[47] = a[44] && !diff && first;
    }
  }
}

// 连线争宫。头 11 项与计分规则相同，末尾两组分别描述本宫和目标宫。
static void leadFeatures(float f[][64], const float (&lines)[8][9]) {
  float room[9]{}, made[9][2]{}, board[9][14]{}, block[9]{}, other[9]{};
  lineFeatures(f, room, made);
  float score = 0, space = 0;
  for (int b = 0; b < 9; ++b) {
    auto &h = board[b];
    __builtin_memcpy(h, input[C+b]+8, 3*sizeof(float));
    h[3] = room[b]/9;
    h[4] = made[b][0]; h[5] = made[b][1]; h[6] = h[4]-h[5]; h[13] = room[b] == 1;
    space += room[b]; score += h[0]-h[1];
    for (int i = 9*b; i < 9*b+9; ++i) {
      auto &a = f[i];
      a[17] = h[6]+a[5];
      a[11] = (a[17] > 0) - h[0]; a[12] = h[1] - (a[17] < 0);
      a[13] = (a[6] > h[6]) - h[1]; a[14] = h[0] - (a[6] < h[6]);
      a[15] = a[11]+a[12]; a[16] = a[13]+a[14];
      h[9] += a[11]; h[10] += a[13];
      h[11] = maxOf(h[11], a[15]); h[12] = maxOf(h[12], a[16]);
      block[b] = maxOf(block[b], a[6]);
      if (!a[4]) other[b] = maxOf(other[b], a[6]);
    }
  }
  // through[b][d] 是经过 b、可在 d 夺宫连线的威胁数。追平会拆线。
  int through[9][9]{}, risk[9]{}, total = 0;
  for (const auto &line : lines) {
    int mine = 0, rival = 0, dest = -1;
    for (int b = 0; b < 9; ++b) if (line[b]) {
      mine += board[b][0] != 0;
      rival += board[b][1] != 0;
      if (board[b][10]) dest = b;
    }
    const bool threat = rival == 2 && dest >= 0;
    total += threat;
    for (int b = 0; b < 9; ++b) if (line[b]) {
      board[b][7] += mine == 2;
      board[b][8] += rival == 2;
      if (threat) { through[b][dest]++; risk[b]++; }
    }
  }
  for (int i = 0; i < C; ++i) {
    const int b = i/9, c = i%9, d = edges[4*c+2].dest-C;
    auto &a = f[i], &back = f[9*c+b];
    const auto &h = board[b];
    a[18] = space == 1 && a[2];
    a[19] = (a[11] && h[7]) || (a[18] && score+a[15] > 0);
    const float left = room[d]-a[4]*a[2];
    a[20] = !left && a[2] && !a[18] && !a[19];
    a[21] = left/9; a[22] = left == 1;
    a[23] = a[4] ? other[d] : block[d];
    const float delta = board[d][6]+a[4]*a[5];
    a[24] = a[2] && !a[18] && !a[19] && !a[20] && delta >= 0 && a[23] > delta;
    const bool cut = a[15] || (a[13] && h[10] == 1);
    a[25] = a[24]*(through[d][d] - a[12]*through[b][d]) + a[20]*(total - cut*risk[b]);
    a[26] = back[0]; a[27] = back[1]; a[28] = back[2];
    a[29] = back[11]; a[30] = back[13]; a[31] = back[15];
    a[32] = score/3; a[33] = input[170][13]; a[34] = input[170][38]; a[35] = space/81;
    __builtin_memcpy(a+36, h, sizeof(h));
    __builtin_memcpy(a+50, board[d], sizeof(h));
  }
}

// 宫内与大盘共用同一种三连分析。中立满宫不计为空位，共用一个空格的双线只算一个胜点。
struct Pattern {
  int me, them, empty, win, block, build, stop, vacant, plus, minus;
};

static void threats(Pattern *p, const float (&lines)[8][9], int (*partners)[9] = nullptr) {
  int mine[8]{}, other[8]{}, empty[8]{};
  for (int l = 0; l < 8; ++l) {
    for (int c = 0; c < 9; ++c) if (lines[l][c]) {
      mine[l] += p[c].me;
      other[l] += p[c].them;
      empty[l] += p[c].empty;
    }
    if (empty[l] != 1) continue;
    for (int c = 0; c < 9; ++c) if (lines[l][c] && p[c].empty) {
      p[c].win |= mine[l] == 2;
      p[c].block |= other[l] == 2;
    }
  }
  for (int l = 0; l < 8; ++l) if (empty[l] >= 2) {
    int won = 0, lost = 0;
    for (int c = 0; c < 9; ++c) if (lines[l][c]) {
      won |= p[c].win;
      lost |= p[c].block;
    }
    for (int c = 0; c < 9; ++c) if (lines[l][c]) {
      if (partners && mine[l]) for (int k = 0; k < 9; ++k) partners[c][k] += int(lines[l][k]);
      if (!p[c].empty) continue;
      p[c].build += mine[l];
      p[c].stop += other[l];
      p[c].vacant += empty[l] == 3;
      p[c].plus += mine[l] && !won;
      p[c].minus += other[l] && !lost;
    }
  }
}

static void standardFeatures(float f[][72], const float (&lines)[8][9]) {
  Pattern local[9][9]{}, macro[9]{};
  int room[9]{}, wins[9]{}, losses[9]{}, risk[9]{}, partners[9][9]{}, target[9];
  int available = 0, totalRisk = 0;
  for (int b = 0; b < 9; ++b) {
    target[b] = edges[4*b+2].dest-C;
    const auto &h = input[C+b];
    auto &m = macro[b];
    m.me = int(h[8]); m.them = int(h[9]); m.empty = !h[11];
    if (!m.empty) continue;
    ++available;
    for (int c = 0; c < 9; ++c) {
      auto &p = local[b][c];
      p.me = int(input[b*9+c][8]);
      p.them = int(input[b*9+c][9]);
      p.empty = !p.me && !p.them;
      room[b] += p.empty;
    }
    threats(local[b], lines);
    for (const auto &p : local[b]) {
      wins[b] += p.win;
      losses[b] += p.block;
    }
  }
  threats(macro, lines, partners);
  float boards[9][16];
  for (int b = 0; b < 9; ++b) {
    const auto &m = macro[b];
    totalRisk += risk[b] = m.block * losses[b];
    const int flags[] = {m.me, m.them, m.empty, int(input[C+b][10]), room[b], m.win, m.block,
                         m.build, m.stop, m.vacant, m.plus, m.minus, wins[b], losses[b], m.win*wins[b], risk[b]};
    for (int k = 0; k < 16; ++k) boards[b][k] = float(flags[k]);
    boards[b][4] /= 9;
  }
  int sendFree[9]{}, toWin[9]{}, toLoss[9]{}, threat[9]{};
  for (int b = 0; b < 9; ++b) for (int c = 0; c < 9; ++c) {
    if (macro[c].empty && wins[c]) threat[b] += partners[b][c];
    if (!local[b][c].empty) continue;
    const int d = target[c];
    sendFree[b] += !macro[d].empty;
    toWin[b] += macro[d].win * wins[d];
    toLoss[b] += risk[d];
  }
  for (int b = 0; b < 9; ++b) for (int c = 0; c < 9; ++c) {
    const auto &p = local[b][c], &back = local[c][b], &m = macro[b];
    const int d = target[c], loop = b == d;
    const bool shut = p.empty && (p.win || room[b] == 1);
    const bool free = p.empty && (!macro[d].empty || (loop && shut));
    const int win = p.win * m.win, open = p.empty - shut, fixed = p.empty - free;
    const int ourNext = (wins[b] + p.plus) * open, theirNext = (losses[b] - p.block) * open;
    const int left = fixed * (room[d] - loop);
    const int theirs = fixed * (losses[d] - loop * p.block);
    const int ours = fixed * (wins[d] + loop * (p.plus - p.win));
    const int anywhere = totalRisk - risk[b] * shut - p.block * m.block * open;
    const int lose = !win && (theirs * macro[d].block + free * anywhere > 0);
    const int i = b*9+c;
    const int flags[] = {
      p.me, p.them, p.empty, int(input[i][10]), loop, p.win, p.block, p.build, p.stop, p.vacant,
      p.plus, p.minus, ourNext, theirNext, ourNext >= 2, theirNext >= 2,
      back.me, back.them, back.empty, back.win, back.block,
      shut, free, win, lose, left, left == 1, theirs, ours, p.win * (threat[b] - (wins[b] > 0)*m.build),
      sendFree[d], toWin[d], toLoss[d], partners[b][c] * !loop * p.empty,
      macro[d].block * back.block, m.win * p.block, m.block * p.win,
    };
    auto &a = f[i];
    for (int j = 0; j < 37; ++j) a[j] = float(flags[j]);
    a[25] /= 9; a[30] /= 9;
    a[37] = available / 9.f; a[38] = input[170][13]; a[39] = input[170][38];
    __builtin_memcpy(a + 40, boards[b], sizeof(boards[b]));
    __builtin_memcpy(a + 56, boards[d], sizeof(boards[d]));
  }
}

template<int D>
static void propagate(const RouteLayer<D> &p, float x[][D], float z[][D], float msg[][D]) {
  float pair[C+1][2*D], board[10][3*D]{}, out[10][2*D];
  for (int i = 0; i < C; ++i) {
    p.norm.run(x[i], z[i]);
    const int b = i/9, c = i%9;
    for (int k = 0; k < D; ++k) {
      board[b][k] += z[i][k];
      board[b][D+k] = c ? maxOf(board[b][D+k], z[i][k]) : z[i][k];
      board[c][2*D+k] += z[i][k];
    }
  }
  for (int i = 0; i < 9; ++i) for (int k = 0; k < D; ++k) {
    board[i][k] /= 9;
    board[i][2*D+k] /= 9;
  }
  dense(C, z, p.pair, p.pairBias, pair);
  dense(9, board, p.board, p.boardBias, msg);
  activate(msg, 9);
  dense(9, msg, p.send, p.sendBias, out);
  for (int i = 0; i < C; ++i) {
    const int b = i/9, c = i%9;
    for (int k = 0; k < D; ++k)
      z[i][k] = pair[i][k] + pair[9*c+b][D+k] + out[b][k] + out[c][D+k];
  }
  activate(z, C);
  dense(C, z, p.mix, p.mixBias, msg);
  for (int i = 0; i < C; ++i) for (int k = 0; k < D; ++k) x[i][k] += msg[i][k];
}

template<int D>
static float *runRoute(const RouteLayer<D> *layers, int depth, const RouteHeads<D> &route,
                       float x[][D], float value, float policy, int legalOnly) {
  float z[C+1][D], msg[C+1][D];
  for (int i = 0; i < depth; ++i) propagate(layers[i], x, z, msg);
  float summary[4*D]{}, v[2*D];
  int ids[C], count = 0, size = 0;
  for (int i = 0; i < C; ++i) {
    const bool legal = input[i][10];
    if (!legalOnly || legal) ids[size++] = i;
    else output[i+3] = 0;
    for (int k = 0; k < D; ++k) {
      summary[k] += x[i][k];
      summary[D+k] = i ? maxOf(summary[D+k], x[i][k]) : x[i][k];
      if (legal) {
        summary[2*D+k] += x[i][k];
        summary[3*D+k] = count ? maxOf(summary[3*D+k], x[i][k]) : x[i][k];
      }
    }
    count += legal;
  }
  for (int k = 0; k < D; ++k) {
    summary[k] /= C;
    summary[2*D+k] /= count ? count : 1;
    if (!count) summary[3*D+k] = -1e4f;
  }
  route.valueNorm.run(summary, summary);
  __builtin_memcpy(v, route.valueBias, sizeof(v));
  for (int j = 0; j < 4*D; ++j) for (int k = 0; k < 2*D; ++k) v[k] += summary[j]*route.valueWeight[j][k];
  activate(&v, 1);
  for (int j = 0; j < 3; ++j) {
    float s = route.offset[j];
    for (int k = 0; k < 2*D; ++k) s += v[k]*route.wdl[k][j];
    output[j] = s/value;
  }
  if (policy) {
    for (int i = 0; i < size; ++i) route.policyNorm.run(x[ids[i]], z[i]);
    dense(size, z, route.hidden, route.hiddenBias, msg);
    activate(msg, size);
    for (int i = 0; i < size; ++i) {
      float s = 0;
      for (int k = 0; k < D; ++k) s += msg[i][k]*route.score[k];
      output[3+ids[i]] = s/policy;
    }
  }
  return output;
}

template<int D, int L, int Channels>
static float *inferRoute(const RouteModel<D,L,Channels> &route, float value, float policy, int legalOnly) {
  float f[C+1][Channels]{}, x[C+1][D];
  if constexpr (Channels == 72) standardFeatures(f, route.lines);
  else if constexpr (Channels == 64) leadFeatures(f, route.lines);
  else routeFeatures(f);
  dense(C, f, route.project, route.bias, x);
  return runRoute(route.layers, L, route.heads, x, value, policy, legalOnly);
}

EXPORT(infer) float *infer(int n, int e, float value, float policy, int legalOnly) {
  if (kernel == LocalFull) return inferRoute(full, value, policy, legalOnly);
  if (kernel == LocalLight) return inferRoute(light, value, policy, legalOnly);
  if (kernel == Cross) return inferRoute(cross, value, policy, legalOnly);
  if (kernel == Lead) return inferRoute(lead, value, policy, legalOnly);
  if (kernel == StandardFull) return inferRoute(standard, value, policy, legalOnly);
  if (kernel == StandardLight) return inferRoute(standardLight, value, policy, legalOnly);
  int ids[C+10], size = 0;
  for (int i = 0; i < C; ++i) {
    if (!legalOnly || input[i][10]) ids[size++] = i;
    else output[i+3] = 0;
  }
  for (int i = 0; i < 9; ++i) ids[size+i] = C+i;
  ids[size+9] = n-1;
  Row x[N];
  encode(x, n, e, ids, size+10);
  heads(x, n, value, policy, ids, size);
  return output;
}
