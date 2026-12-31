import hashlib
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from time import perf_counter
from types import SimpleNamespace

import numpy as np

from workspace import folder, read, write
from selfplay import binary, packet

CHUNK = 512


def tasks(dataset, split, ids, extra, rng):
    paths = read(dataset / "paths.json")
    table = np.memmap(dataset / f"{split}.i32", np.int32, "r").reshape(-1, 8)
    games, plies = table[ids, 3:5].T
    seq = np.zeros((len(paths), 81), np.uint8)
    for i, moves in enumerate(paths):
        seq[i, :len(moves)] = moves
    rows = np.zeros((len(ids), 88), np.uint8)
    rows[:, :81] = seq[games]
    rows[:, 81] = plies
    if extra:
        rows[:, 82] = rng.integers(1, extra + 1, len(ids))
    rows[:, 84:] = rng.integers(0, 256, (len(ids), 4), dtype=np.uint8)
    return rows


def unsolved_ids(ids, source, digest, solved):
    # 直接求解的 ids 指向原分区中的一帧。只跳过已取得逐着全证的项，先前超时仍可补算。
    for key in solved:
        with np.load(folder(key) / "positions.npz") as result:
            previous = result["ids"]
            if (str(result["digest"]) != digest or previous.ndim != 1 or previous.dtype.kind not in "iu"
                    or np.any(previous < 0) or np.any(previous >= len(source))
                    or not np.array_equal(source[previous], result["frames"])):
                raise ValueError("已有证明的局面或数据摘要与待补算分区不匹配")
            ids = ids[~np.isin(ids, previous)]
    return ids


def solve(job):
    a = SimpleNamespace(**job["config"])
    out = folder(job["id"])
    dataset = folder(a.dataset)
    rule = job["id"].split("/")[0]
    if a.split not in ("train", "val", "cal", "test") or not 1 <= a.cap <= 2_000_000_000:
        raise ValueError("求解分区或节点上限不合法")
    if a.extra and a.split != "train":
        raise ValueError("只对训练集派生分支")
    request = packet(rule)

    start = perf_counter()
    exe = binary("solve")
    table = np.memmap(dataset / f"{a.split}.i32", np.int32, "r").reshape(-1, 8)
    source = np.memmap(dataset / f"{a.split}.bin", np.uint8, "r").reshape(-1, 200)
    rng = np.random.default_rng(a.seed)
    ids = np.flatnonzero((table[:, 4] >= a.low) & (table[:, 4] <= a.high))
    if rule == "standard":
        keep = []
        for i in range(0, len(ids), 8192):
            subset = ids[i:i+8192]
            boards = source[subset, :81].reshape(-1, 9, 9)
            remaining = (((boards & 3) == 0).sum(2)*((source[subset, 81:90] & 8) == 0)).sum(1)
            keep.append(subset[(remaining <= a.remaining) & (remaining >= a.min_remaining)])
        ids = np.concatenate(keep) if keep else np.empty(0, np.int64)
    digest = read(dataset / "dataset.json")["digest"]
    ids = unsolved_ids(ids, source, digest, job["config"].get("solved", []))
    if not len(ids):
        raise ValueError("筛选后没有待求解的局面")
    if a.samples:
        count = a.samples if a.extra else min(a.samples, len(ids))
        ids = rng.choice(ids, count, replace=count > len(ids))
    else:
        rng.shuffle(ids)
    rows = tasks(dataset, a.split, ids, a.extra, rng)
    config = dict(digest=digest, solver=exe.stem,
                  seed=a.seed, split=a.split, low=a.low, high=a.high, samples=a.samples, extra=a.extra,
                  cap=a.cap, rows=hashlib.sha256(rows).hexdigest())
    meta = out / "config.json"
    if meta.exists() and read(meta) != config:
        raise ValueError("已生成的残局数据来源不同")
    write(meta, config)

    def chunk(i):
        if (out / "pause").exists():
            raise InterruptedError
        target = out / f"{i:05d}.bin"
        part = slice(i*CHUNK, (i+1)*CHUNK)
        if target.exists():
            return np.fromfile(target, np.uint8).reshape(-1, 288)
        result = subprocess.run([exe, str(a.cap)], input=request+rows[part].tobytes(), stdout=-1, check=True)
        labels = np.frombuffer(result.stdout, np.uint8).reshape(-1, 288)
        assert len(labels) == len(rows[part])
        if not a.extra:
            assert np.array_equal(labels[:, :200], source[ids[part]])
        temporary = target.with_suffix(".tmp")
        labels.tofile(temporary)
        temporary.replace(target)
        return labels

    n = (len(rows)+CHUNK-1)//CHUNK
    solved = nodes = count = 0
    with ThreadPoolExecutor(max_workers=a.workers) as pool:
        for i, future in enumerate(as_completed([pool.submit(chunk, i) for i in range(n)]), 1):
            batch = future.result()
            count += len(batch)
            solved += int(batch[:, 281].sum())
            nodes += int(batch[:, 284:].copy().view(np.uint32).sum())
            if i % 25 == 0 or i == n or i == 1:
                write(out / "progress.json", dict(chunks=i, total=n, solved=solved, frames=count))
                print(f"{i}/{n} 已解 {solved}/{count}  {perf_counter()-start:.1f}s", flush=True)
    data = np.concatenate([chunk(i) for i in range(n)])
    mask = data[:, 281] != 0
    labels = data[mask, 200:281]
    if a.extra:
        mask = distinct_branches(dataset, data, mask, job["config"].get("exclude", []))
        labels = data[mask, 200:281]
        solved = int(mask.sum())
    legal = (data[mask, :81] & 4) != 0
    assert np.array_equal(labels != 0, legal)
    best = np.where(labels, labels, 4).min(1)
    log = dict(count=count, solved=solved, nodes=nodes, wdl=np.bincount(best, minlength=4)[1:].tolist(),
               critical=int((best < labels.max(1)).sum()), seconds=perf_counter()-start)
    tmp = out / "positions.tmp.npz"
    np.savez(tmp, ids=ids[mask], frames=data[mask, :200], labels=labels, digest=config["digest"])
    tmp.replace(out / "positions.npz")
    write(out / "summary.json", log)
    for i in range(n):
        (out / f"{i:05d}.bin").unlink()
    return log


def held_children(dataset, weights):
    # 只读取留出帧的占格和合法掩码。换手后原有双方棋子互换视角，新子属于对方。
    for split in ("val", "cal", "test"):
        source = np.memmap(dataset / (split + ".bin"), np.uint8, "r").reshape(-1, 200)
        for start in range(0, len(source), 4096):
            cells = source[start:start+4096, :81]
            parents = (((cells & 1) << 1) | ((cells & 2) >> 1)) @ weights
            rows, moves = np.nonzero(cells & 4)
            yield (parents[rows] + 2 * weights[moves]).min(1)


def distinct_branches(dataset, data, mask, exclude, *, protect_children=False):
    # 排除原棋谱的所有中间局面，包括留出局中未抽中的帧。忽略指引可能多删，但不会放入重复局面。
    maps = np.array(read(dataset / "d4.json"))
    salts = np.random.default_rng(815041).integers(0, 2**64, 81, dtype=np.uint64)
    weights = salts[maps].T.copy()
    selected = np.flatnonzero(mask)
    values = []
    for i in range(0, len(selected), 8192):
        chunk = data[selected[i:i+8192], :81] & 3
        values.append((chunk @ weights).min(1))
    if not values:
        return mask
    keys, first = np.unique(np.concatenate(values), return_index=True)
    if protect_children:
        held = np.unique(np.concatenate(list(held_children(dataset, weights))))
        keep = ~np.isin(keys, held)
        keys, first = keys[keep], first[keep]
    paths = read(dataset / "paths.json")
    for key in exclude:
        path = folder(key)
        if (path / "positions.npz").exists():
            with np.load(path / "positions.npz") as source:
                frames = source["frames"]
                held = np.concatenate([((frames[i:i+8192, :81] & 3) @ weights).min(1)
                                       for i in range(0, len(frames), 8192)]) if len(frames) else []
            keep = ~np.isin(keys, held)
            keys, first = keys[keep], first[keep]
        elif (path / "starts.json").exists():
            paths.extend(row["moves"] for row in read(path / "starts.json"))
        elif (path / "test.json").exists():
            for split in ("select", "test"):
                file = path / f"{split}.json"
                if file.exists():
                    paths.extend(row["moves"] for row in read(file))
        elif (path / "games.jsonl").exists():
            with (path / "games.jsonl").open(encoding="utf-8") as f:
                paths.extend(g.get("prefix", []) + g["moves"] for g in map(json.loads, f))
        elif entries := sorted(path.rglob("openings.json")):
            for file in entries:
                openings = read(file)
                paths.extend([row["prefix"] for row in openings["rows"]] if isinstance(openings, dict) else openings)
        else:
            raise ValueError(f"找不到需要隔离的棋谱或起点 {key}")
    lengths = np.array([len(row) for row in paths])
    seq = np.zeros((len(paths), 81), np.uint8)
    for i, moves in enumerate(paths):
        seq[i, :len(moves)] = moves
    x = np.zeros((len(paths), 8), np.uint64)
    o = np.zeros_like(x)
    for ply in range(82):
        ids = np.flatnonzero(lengths >= ply)
        if not len(ids):
            break
        signature = (x[ids] + 2*o[ids]).min(1)
        keep = ~np.isin(keys, signature)
        keys, first = keys[keep], first[keep]
        ids = ids[lengths[ids] > ply]
        if not len(ids):
            break
        x[ids] += weights[seq[ids, ply]]
        x, o = o, x
    keep = np.zeros_like(mask)
    keep[selected[first]] = True
    return keep
