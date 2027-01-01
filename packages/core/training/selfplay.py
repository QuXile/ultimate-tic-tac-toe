from types import SimpleNamespace
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from time import perf_counter

import torch

from data import Dataset
from workspace import HERE, ROOT, folder, read, read_openings, sha, sync_file, write
from native_bridge import Engine
from opening_mix import OpeningMix, opening_schedule


def completed(file, count, mix):
    """一次读取已完成的编号，同时恢复去重集合。未写完的最后一行不算完成。"""
    done = set()
    if file.exists():
        with file.open("rb+") as f:
            while line := f.readline():
                if not line.endswith(b"\n"):
                    f.truncate(f.tell()-len(line))
                    break
                game = json.loads(line)
                i = game["id"]
                if type(i) is not int or not 0 <= i < count or i in done:
                    raise ValueError("对局编号重复或越界")
                if mix and not mix.accept(game):
                    raise ValueError("已有自弈日志含重复棋谱或过量开局")
                done.add(i)
    return done


def play(job):
    key, cfg = job["id"], job["config"]
    path, rule = folder(key), key.split("/")[0]
    task = job["task"]
    a = SimpleNamespace(**cfg)
    a.mode, a.name = ("generate" if task == "selfplay" else "arena"), path.name
    if a.mode == "generate":
        starts, a.start, a.opponent = None, 0, None
        a.schedule = opening_schedule(rule != "standard", a.temperature, a.until)
    else:
        starts = read_openings(folder(a.openings) / "openings.json", pairs=True)
        if a.start + a.games//2 > len(starts):
            raise ValueError("换边起点数不足")
    data = Dataset(folder(a.dataset), a.device)
    config = dict(vars(a), rule=data.info["plan"]["rule"], source=job["source"]["core"], torch=str(torch.__version__))
    saved = path / "config.json"
    if task == "selfplay":
        sampling = path / "sampling.json"
        if not sampling.exists():
            if saved.exists() or (path / "games.jsonl").exists():
                raise ValueError("自弈缺少原始采样清单")
            prepare = ["node", "--max-old-space-size=8192", HERE / "prepare-selfplay.mjs", path, ROOT]
            write(sampling, subprocess.check_output(prepare, encoding="utf-8"))
        config.update(settings=read(sampling)["settings"], sampling=sha(sampling))
    if saved.exists():
        if read(saved) != config:
            raise ValueError("自弈参数或采样清单变化")
    elif (path / "games.jsonl").exists():
        raise ValueError("自弈缺少原始参数")
    else:
        write(saved, config)
    bindings = job["models"]
    a.model = (bindings["policy"]["id"], bindings["value"]["id"])
    roles = {v["id"]: v["role"] for v in bindings.values() if "id" in v}
    if a.opponent and a.opponent not in ("mcts", "minimax"):
        a.opponent = (a.opponent, a.opponent)
    with ExitStack() as stack:
        collect(Engine(a.batch, stack, data, roles), a, path, starts)
    result = read(path / "audit.json")
    return {k:v for k,v in result.items() if k not in ("openings", "mix")}


def collect(engine, a, folder, starts):
    log, stop = folder / "games.jsonl", folder / "pause"
    generate = a.mode == "generate"
    mix = OpeningMix(a.batch, folder, engine.gpu.data.path, a.schedule) if generate else None
    done = completed(log, a.games, mix)
    audit = ["node", HERE / "check-selfplay.mjs", folder]
    if len(done) == a.games:
        subprocess.run(audit, check=True, stdout=subprocess.DEVNULL)
        print(a.name, "已完成", len(done))
        return
    second_tree = not generate and a.opponent not in ("mcts", "minimax")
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
    moves = recorded = total = reused = 0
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
            nonlocal moves, recorded, total, reused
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
                recorded += len(g["moves"])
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
                 recorded_moves=recorded, recorded_moves_s=recorded/elapsed,
                 visits=total, reused=reused, predictions=gpu.nodes, predictions_s=gpu.nodes/elapsed,
                 calls=gpu.calls, padded=gpu.padded, peak_mib=torch.cuda.max_memory_allocated()/2**20 if gpu.cuda else None)
    with (folder / "timing.jsonl").open("a") as f:
        f.write(json.dumps(stats)+"\n")
        sync_file(f)
    print(a.name, stats, flush=True)
    if active:
        raise InterruptedError
    subprocess.run(audit, check=True, stdout=subprocess.DEVNULL)
