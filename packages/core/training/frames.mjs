import assert from 'node:assert/strict';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import graph from './graph.json' with { type: 'json' };

// 格与宫的第 8–12 列压成五位，末尾保留全局节点的 27 个浮点特征。
export function packFrame(nodes, buffer, offset, map) {
  for (let i = 0; i < 90; i++) {
    const a = i * graph.width + 8;
    const j = !map ? i : i < 81 ? map[i] : 81 + map[i - 81] % 9;
    buffer[offset + j] = nodes[a] | nodes[a + 1] << 1 | nodes[a + 2] << 2 | nodes[a + 3] << 3 | nodes[a + 4] << 4;
  }
  buffer.set(new Uint8Array(nodes.buffer, nodes.byteOffset + nodes.byteLength - 108, 108), offset + 92);
}

// 只把票数分给保持当前棋子、可选格、归属和目标宫不变的变换。归一化由调用方决定。
export function sharePolicy(maps, board, offset, row) {
  let original;
  symmetry: for (let t = 1; t < maps.length; t++) {
    const map = maps[t];
    for (let i = 0; i < 81; i++) if (board[offset + i] !== board[offset + map[i]]) continue symmetry;
    for (let i = 0; i < 9; i++) if (board[offset + 81 + i] !== board[offset + 81 + map[i] % 9]) continue symmetry;
    original ??= row.slice();
    for (let i = 0; i < 81; i++) row[map[i]] += original[i];
  }
  return !!original;
}

// 同一批内的索引和棋盘行对齐，下一批复用缓冲区。
export const BLOCK = 8192;
export function* frameBatches(dir, name, n, { boards = true, table = false } = {}) {
  const files = [];
  function open(ext, width) {
    const fd = openSync(join(dir, name + ext), 'r');
    const data = Buffer.allocUnsafe(BLOCK * width);
    files.push({ fd, width, data });
    assert.equal(fstatSync(fd).size, n * width, name + ext + ' 行数不符');
    return data;
  }
  try {
    const cells = boards && open('.bin', 200);
    const index = table && open('.i32', 32);
    for (let begin = 0; begin < n; begin += BLOCK) {
      const length = Math.min(BLOCK, n - begin);
      for (const { fd, width, data } of files) {
        const bytes = length * width;
        for (let at = 0; at < bytes;) {
          const got = readSync(fd, data, at, bytes - at);
          if (!got) throw Error('局面文件提前结束');
          at += got;
        }
      }
      yield { begin, length, cells, index: table && new Int32Array(index.buffer, index.byteOffset, length * 8) };
    }
  } finally {
    for (const { fd } of files) closeSync(fd);
  }
}
