from types import SimpleNamespace
import ctypes as ct
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from time import perf_counter

import numpy as np
import torch

from data import Dataset
from workspace import HERE, ROOT, folder, read, sync_file, write
from selfplay_gpu import Inference
from opening_mix import OpeningMix, opening_schedule

REFERENCE = HERE / "selfplay-reference.mjs"

def packet(rule):
    return subprocess.check_output(["node", REFERENCE, "packet", "0", rule])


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
    children = []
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
            children.append(frames[1:][outcomes[i] == 0])
    finally:
        lib.free_trees(tree)
    return outcomes, plies, np.concatenate(children)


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
        self.lib = native()
        self.gpu = Inference(capacity, data, roles)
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
        count, pending, steps = len(indices), 0, 0
        self.slots[:count] = indices
        while count:
            pending = self.lib.search_batch(self.trees, self.slots.ctypes.data, count, pending, limit,
                cpuct, tactics, noise, gpu.input.data_ptr(), gpu.output.data_ptr(),
                self.result.ctypes.data, mix.sampling.ctypes.data if mix else None)
            if pending < 0:
                raise ValueError("搜索推理结果非有限")
            if pending:
                gpu.run(model, pending)
            # 仍在搜索的排在前面。已选好走法的棋盘可以立刻落子并进入下一批。
            used = pending
            if refill:
                for j in range(pending, count):
                    slot = int(self.slots[j])
                    if refill(slot, None):
                        self.slots[used] = slot
                        used += 1
                steps += 1
                if steps % 64 == 0 and pause.exists():
                    break
            count = used


def completed(file):
    done = set()
    if file.exists():
        with file.open("rb+") as f:
            while line := f.readline():
                if not line.endswith(b"\n"):
                    f.truncate(f.tell()-len(line))
                    break
                game = json.loads(line)
                if game["id"] in done:
                    raise ValueError("发现重复对局编号")
                done.add(game["id"])
    return done


def play(job):
    key, cfg = job["id"], job["config"]
    path, rule = folder(key), key.split("/")[0]
    task = job["task"]
    if task in ("openings", "mix", "selfplay"):
        subprocess.run(["node", "--max-old-space-size=8192", HERE / "prepare-selfplay.mjs", path, ROOT], check=True)
        if task == "mix":
            result = read(path / "meta.json")
            return dict(positions=result["n"], digest=result["digest"], totals=result["totals"])
        if task == "openings":
            return {"count": len(read(path / "openings.json"))}
    a = SimpleNamespace(**cfg)
    a.mode, a.name = ("generate" if task == "selfplay" else "arena"), path.name
    if a.mode == "generate":
        if not (0 <= a.noise <= 1 and 0 <= a.temperature <= 5 and isinstance(a.until, int) and 0 <= a.until <= 81):
            raise ValueError("自弈采样参数越界")
        starts, a.start, a.opponent = None, 0, None
        a.schedule = opening_schedule(rule != "standard", a.temperature, a.until)
    else:
        starts = read(folder(a.openings) / "openings.json")
        if a.start < 0 or a.games % 2 or a.start + a.games//2 > len(starts):
            raise ValueError("需要足够的不重复换边起点和偶数局")
        if not (1 <= a.opp_visits <= 4096 and 0 < a.opp_cpuct <= 10 and 1 <= a.depth <= 32 and 1 <= a.iterations <= 8000000):
            raise ValueError("对手的搜索参数越界")
    if not (a.games > 0 and 1 <= a.batch <= 512 and 1 <= a.visits <= (2048 if a.mode == "generate" else 4096)
            and 0 < a.cpuct <= 10):
        raise ValueError("对局数量、批容量或搜索参数越界")
    data = Dataset(folder(a.dataset), a.device)
    config = dict(vars(a), rule=data.info["plan"]["rule"], source=job["source"]["core"], torch=str(torch.__version__))
    if (path / "config.json").exists() and read(path / "config.json") != config:
        raise ValueError("自弈参数变化")
    write(path / "config.json", config)
    a.model = (cfg.get("policy", a.model), cfg.get("value", a.model))
    roles = dict.fromkeys(a.model, a.role)
    if a.opponent and a.opponent not in ("mcts", "minimax"):
        if a.opponent in roles and a.opponentRole != a.role:
            raise ValueError("对比同一实验的不同轮次时，请先分别导出模型")
        roles[a.opponent] = a.opponentRole
        a.opponent = (a.opponent, a.opponent)
    with ExitStack() as stack:
        collect(Engine(a.batch, stack, data, roles), a, path, starts)
    result = read(path / "audit.json")
    return {k:v for k,v in result.items() if k not in ("openings", "mix")}


def collect(engine, a, folder, starts):
    log, stop = folder / "games.jsonl", folder / "pause"
    done = completed(log)
    audit = ["node", HERE / "check-selfplay.mjs", folder]
    if len(done) == a.games:
        subprocess.run(audit, check=True, stdout=subprocess.DEVNULL)
        print(a.name, "已完成", len(done))
        return
    generate = a.mode == "generate"
    second_tree = not generate and a.opponent not in ("mcts", "minimax")
    mix = OpeningMix(a.batch, log, engine.gpu.data.path, a.schedule) if generate else None
    ref = engine.reference(a.opponent, a.depth if a.opponent == "minimax" else a.iterations) if not generate and not second_tree else None
    pending = iter(i for i in range(a.games) if i not in done)
    active = {}
    gpu = engine.gpu
    if a.device != gpu.data.device:
        raise ValueError("当前推理设备与实验设置不一致")
    if a.batch > gpu.capacity:
        raise ValueError("超出批容量")
    gpu.reset()
    if gpu.cuda:
        torch.cuda.reset_peak_memory_stats()
    first = len(done)
    moves = total = reused = 0
    prepare = gpu.prepare_seconds
    begin = perf_counter()

    def start(slot, retry=None):
        i = next(pending, None) if retry is None else retry
        if i is None:
            return
        index = a.start + i//2
        prefix = [] if generate else starts[index]
        side = 0 if generate else (i ^ index) & 1
        game_seed = a.seed ^ ((i if generate else index)*0x9e3779b1 & 0xffffffff)
        if mix:
            prefix, game_seed, layer = mix.start(slot, i, game_seed)
        engine.reset(slot, game_seed, prefix)
        if second_tree:
            engine.reset(slot+a.batch, game_seed, prefix)
        active[slot] = dict(id=i, prefix=prefix, moves=[], side=side, seed=game_seed)
        if generate:
            active[slot]["frames"] = []
            if mix:
                active[slot].update(stratum=layer, retries=mix.retries[i])

    for j in range(a.batch):
        start(j)
    with log.open("ab") as f, ThreadPoolExecutor(max_workers=1) as workers:
        def finish(j, move):
            nonlocal moves, total, reused
            g = active[j]
            if move is None:
                row = engine.result[j]
                move, visits, old, proof = map(int, row[:4])
                total += visits
                reused += old
                if generate:
                    counts = row[4:]
                    g["frames"].append(dict(policy=[[int(m), int(counts[m])] for m in counts.nonzero()[0]],
                        visits=visits, reused=old, proof=None if proof == 2 else proof))
            result = engine.advance(j, move, a.reuse)
            if second_tree:
                other = engine.advance(j+a.batch, move, a.opp_reuse)
                assert result == other
            g["moves"].append(move)
            moves += 1
            if mix and len(g["prefix"]) + len(g["moves"]) == 6 and not mix.accept(g, opening=True):
                start(j, g["id"])
                return True
            if result:
                if mix and not mix.accept(g):
                    start(j, g["id"])
                    return True
                g["winner"] = result-1
                if generate:
                    for ply, frame in enumerate(g["frames"]):
                        frame["value"] = 0 if result == 3 else (1 if result-1 == (ply+len(g["prefix"]))%2 else -1)
                f.write((json.dumps(g, separators=(",", ":"))+"\n").encode())
                f.flush()
                done.add(g["id"])
                del active[j]
                start(j)
                if len(done) % 32 == 0:
                    sync_file(f)
                    write(folder / "progress.json", dict(games=len(done), total=a.games, seconds=perf_counter()-begin))
                    print(a.name, len(done), "/", a.games, f"{perf_counter()-begin:.1f}s", flush=True)
            return j in active

        if generate:
            engine.search(list(active), a.model, a.visits, a.cpuct, a.tactics, a.noise,
                          refill=finish, pause=stop, mix=mix)
        while not generate and active and not stop.exists():
            home, away = [], []
            for j, g in active.items():
                other = (len(g["prefix"]) + len(g["moves"])) % 2 != g["side"]
                (away if other else home).append(j)
            if ref and away:
                request = [dict(moves=active[j]["prefix"]+active[j]["moves"],
                                seed=active[j]["seed"] ^ ((len(active[j]["moves"])+1)*0x85ebca6b & 0xffffffff))
                           for j in away]
                waiting = workers.submit(ref.play, request)
            engine.search(home, a.model, a.visits, a.cpuct, a.tactics)
            if second_tree:
                engine.search([j+a.batch for j in away], a.opponent, a.opp_visits, a.opp_cpuct, a.tactics)
                picks = [int(engine.result[j+a.batch, 0]) for j in away]
            elif away:
                picks = waiting.result()
            else:
                picks = []
            for j in home:
                finish(j, None)
            for j, move in zip(away, picks, strict=True):
                finish(j, move)
        sync_file(f)
    elapsed = perf_counter() - begin
    warm = gpu.prepare_seconds-prepare
    stats = dict(started_from=first, completed=len(done), new_games=len(done)-first, seconds=elapsed,
                 prepare_seconds=warm, games_s=(len(done)-first)/elapsed, moves=moves, moves_s=moves/elapsed,
                 visits=total, reused=reused, predictions=gpu.nodes, predictions_s=gpu.nodes/elapsed,
                 calls=gpu.calls, padded=gpu.padded, peak_mib=torch.cuda.max_memory_allocated()/2**20 if gpu.cuda else None)
    with (folder / "timing.jsonl").open("a") as f:
        f.write(json.dumps(stats)+"\n")
        sync_file(f)
    print(a.name, stats, flush=True)
    if active:
        raise InterruptedError
    subprocess.run(audit, check=True, stdout=subprocess.DEVNULL)
