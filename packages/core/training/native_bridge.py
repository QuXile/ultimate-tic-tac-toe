"""Shared CPU bridge for solver requests, batched search and child replay."""
import ctypes as ct
import json
from functools import cache
from pathlib import Path
import subprocess

import numpy as np

from workspace import HERE, read
from validation import SEARCH_BATCH

REFERENCE = HERE / "selfplay-reference.mjs"


def packet(rule):
    return subprocess.check_output(["node", REFERENCE, "packet", "0", rule])


@cache
def binary(kind):
    return Path(subprocess.check_output(["node", HERE / "native.mjs", kind], encoding="utf-8"))


def native():
    lib = ct.CDLL(str(binary("puct")))
    ptr, i, f = ct.c_void_p, ct.c_int, ct.c_float
    lib.make_trees.argtypes = [i, ptr, i]
    lib.make_trees.restype = ptr
    lib.free_trees.argtypes = [ptr]
    lib.free_trees.restype = None
    lib.reset_tree.argtypes = [ptr, i, ct.c_uint32, ptr, i]
    lib.advance_tree.argtypes = [ptr, i, i, i]
    lib.candidate_frames.argtypes = [ptr, ptr, ptr]
    lib.candidate_frames.restype = None
    lib.search_batch.argtypes = [ptr, ptr, i, i, i, f, i, f, ptr, ptr, ptr, ptr]
    return lib


def candidate_frames(data, split, ids, parents):
    """核对每个原局面，只打包合法且尚未终局的应手局面，顺序与 outcomes == 0 一致。"""
    paths = read(data.path / "paths.json")
    games, plies = data.table(split)[ids, 3:5].T
    frames = np.empty((82, 200), dtype=np.uint8)
    outcomes = np.empty((len(ids), 81), dtype=np.int32)
    # 按合法着预留上界，直接写入非终局的子局面，避免每个父局面再留一份数组。
    children = np.empty((np.count_nonzero(parents[:, :81] & 4), 200), dtype=np.uint8)
    used = 0
    lib = native()
    request = packet(data.rule)
    tree = lib.make_trees(1, request, len(request)//4)
    if not tree:
        raise ValueError("引擎规则与验算局面不匹配")
    try:
        for i, (game, ply) in enumerate(zip(games, plies, strict=True)):
            prefix = np.asarray(paths[game][:ply], dtype=np.int32)
            if len(prefix) != ply or lib.reset_tree(tree, 0, 0, prefix.ctypes.data, len(prefix)):
                raise ValueError("无法重放待评估的局面")
            lib.candidate_frames(tree, frames.ctypes.data, outcomes[i].ctypes.data)
            if not np.array_equal(frames[0], parents[i]):
                raise ValueError("重放局面与逐着标签不匹配")
            batch = frames[1:][outcomes[i] == 0]
            children[used:used+len(batch)] = batch
            used += len(batch)
    finally:
        lib.free_trees(tree)
    return outcomes, plies, children[:used]


class Reference:
    def __init__(self, algorithm, work, rule):
        self.child = subprocess.Popen(["node", REFERENCE, algorithm, str(work), rule], text=True,
                                      stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        if not json.loads(self.child.stdout.readline())["ready"]:
            raise RuntimeError(f"{algorithm} 启动失败")

    def play(self, requests):
        self.child.stdin.write(json.dumps(requests) + "\n")
        self.child.stdin.flush()
        return json.loads(self.child.stdout.readline())

    def close(self):
        self.child.stdin.close()
        if self.child.wait() != 0:
            raise RuntimeError("对照搜索异常退出")


class Engine:
    def __init__(self, capacity, stack, data, roles):
        from selfplay_gpu import Inference
        self.lib = native()
        self.gpu = Inference(capacity, data, roles)
        if self.gpu.cuda and capacity > SEARCH_BATCH:
            stack.callback(self.gpu.stream.synchronize)
        self.slots = np.empty(capacity, dtype=np.int32)
        self.result = np.empty((capacity*2, 85), dtype=np.int32)
        request = packet(data.rule)
        self.trees = self.lib.make_trees(2*capacity, request, len(request)//4)
        if not self.trees:
            raise ValueError("引擎规则与自弈程序不匹配")
        stack.callback(self.lib.free_trees, self.trees)
        self.stack, self.references = stack, {}

    def reference(self, algorithm, work):
        key = (algorithm, work)
        if key not in self.references:
            ref = self.references[key] = Reference(algorithm, work, self.gpu.data.rule)
            self.stack.callback(ref.close)
        return self.references[key]

    def reset(self, slot, seed, prefix):
        buf = np.array(prefix, np.int32)
        if self.lib.reset_tree(self.trees, slot, seed, buf.ctypes.data, len(buf)):
            raise ValueError("起点非法或已经终局")

    def advance(self, slot, m, reuse):
        result = self.lib.advance_tree(self.trees, slot, m, reuse)
        if result < 0:
            raise ValueError(f"对弈产生非法落子 {m}")
        return result

    def search(self, indices, model, limit, cpuct, tactics, noise=0., refill=None, pause=None, mix=None):
        gpu = self.gpu
        size = len(indices)
        split = size > SEARCH_BATCH
        if size > len(self.slots) or (split and (not gpu.cuda or size > 2 * SEARCH_BATCH)):
            raise ValueError("超出批容量")
        self.slots[:size] = indices
        # CPU 推进一批棋局时，另一批可在 GPU 上推理。每批只等待自己的完成事件。
        chunks = []
        counts = []
        for offset in range(0, size, SEARCH_BATCH):
            slots = self.slots[offset:min(size, offset + SEARCH_BATCH)]
            ready = gpu.ready[len(chunks)] if split else None
            chunks.append((slots, offset, gpu.input[offset:].data_ptr(), gpu.output[offset:].data_ptr(), ready))
            counts.append(len(slots))
        pending = [0] * len(chunks)
        sampling = mix.sampling.ctypes.data if mix else None
        steps = 0
        while any(counts):
            for i, (slots, offset, inputs, outputs, ready) in enumerate(chunks):
                count = counts[i]
                if not count:
                    continue
                if ready is not None and pending[i]:
                    ready.synchronize()
                n = self.lib.search_batch(self.trees, slots.ctypes.data, count, pending[i], limit,
                    cpuct, tactics, noise, inputs, outputs, self.result.ctypes.data, sampling)
                if n == -2:
                    raise ValueError("批次大小或搜索次数超出本机引擎范围")
                if n < 0:
                    raise ValueError("搜索推理结果非有限")
                if n:
                    gpu.run(model, n, offset, ready)
                pending[i] = n
                if refill:
                    for j in range(n, count):
                        slot = int(slots[j])
                        if refill(slot, None):
                            slots[n] = slot
                            n += 1
                counts[i] = n
            steps += 1
            if refill and steps % 64 == 0 and pause.exists():
                if split:
                    gpu.stream.synchronize()
                break
