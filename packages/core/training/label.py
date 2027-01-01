import json
import subprocess
from contextlib import ExitStack
from time import perf_counter
from types import SimpleNamespace

import numpy as np

from frames import FrameStore
from fragments import bind_config, fill
from workspace import folder, read, sha, write, HERE
from native_bridge import Engine, binary

BATCH = 256
CHUNK = 2048


def symmetrize(boards, votes, dataset):
    maps = np.asarray(read(dataset / "d4.json"))
    # 原方向已计一次。只累加保持该局面的变换，逐个比较对称键，无需堆叠排序。
    sums = votes.copy()
    canonical = np.ascontiguousarray(boards).view("S90").ravel()
    for m in maps:
        if np.array_equal(m, np.arange(81)):
            continue
        b = np.ascontiguousarray(boards[:, np.r_[m, 81 + m[:9] % 9]])
        key = b.view("S90").ravel()
        canonical = np.where(key < canonical, key, canonical)
        same = (b == boards).all(1)
        sums[same] += votes[same][:, m]
    sums /= sums.sum(1, keepdims=True)
    return sums, len(np.unique(canonical))


def batches(data):
    n = len(data.table("train"))
    with (data.path / "train.bin").open("rb") as file:
        for start in range(0, n, 32768):
            count = min(n - start, 32768)
            yield start, np.fromfile(file, np.uint8, count * 200).reshape(count, 200)
        if file.read(1):
            raise ValueError("训练帧和索引长度不一致")


def selected(data, ids):
    # 再顺序扫描一次，只让选中的局面常驻，按抽样顺序回填。
    frames = np.empty((len(ids), 90), np.uint8)
    for start, batch in batches(data):
        keep = (ids >= start) & (ids < start + len(batch))
        frames[keep] = batch[ids[keep]-start, :90]
    return frames


def pick(data, seed, quota):
    rng = np.random.default_rng(seed)
    table = data.table("train")
    game, ply, _, _, group = table[:, 3:].T
    eligible = np.empty(len(table), bool)
    for start, batch in batches(data):
        keep = (batch[:, :81] & 4).sum(1) >= 3*4
        if data.rule == "local-lines":
            scores = batch[:, 92:].view(np.float32)[:, 21:23]
            keep &= np.abs(scores[:, 0]-scores[:, 1])*72 < 1.1
        eligible[start:start+len(batch)] = keep
    used = np.zeros(1+game.max(), np.int32)
    families = np.zeros(1+group.max(), np.int32)
    result = []
    for lower, upper in ((6, 16), (17, 26), (27, 36), (37, 46)):
        rows = []
        mask = (ply >= lower) & (ply <= upper) & eligible
        for i in rng.permutation(np.flatnonzero(mask)):
            g, f = game[i], group[i]
            if used[g] >= 4 or families[f] >= 48:
                continue
            rows.append(i)
            used[g] += 1
            families[f] += 1
            if len(rows) == quota:
                break
        if len(rows) < quota:
            raise ValueError(f"{lower}–{upper} 手只有 {len(rows)} 个合格局面")
        result.extend(rows)
    return rng.permutation(result)


def label(engine, model, visits, table, paths, ids, seed):
    for j, i in enumerate(ids):
        game, ply = table[i, 3:5]
        engine.reset(j, seed ^ int(i), paths[game][:ply])
    engine.search(range(len(ids)), (model,model), visits, 1.5, True)
    result = engine.result[:len(ids)]
    assert not result[:, 2].any() and (result[:, 1] <= visits).all()
    return result[:, 3:].astype(np.int16)


def search(job):
    a = SimpleNamespace(**job["config"])
    out = folder(job["id"])
    cpu = a.model == "mcts"
    if cpu:
        data = FrameStore(folder(a.dataset))
    else:
        from data import Dataset
        data = Dataset(folder(a.dataset), "cuda")
    table = data.table("train")
    paths = read(data.path / "paths.json")
    ids = pick(data, a.seed, a.per_stage)
    config = dict(job["config"], digest=data.digest, binary=sha(binary("teacher" if cpu else "puct")))
    meta = out / "config.json"
    version = bind_config(meta, config)
    pause = out / "pause"
    start = perf_counter()
    results = np.empty((len(ids), 82), np.int32 if cpu else np.int16)
    chunks = []
    with ExitStack() as stack:
        if not cpu:
            engine = Engine(BATCH, stack, data, {a.model:a.role})
        for begin in range(0, len(ids), CHUNK):
            path = out / f"{begin:06d}.part"
            chunks.append(path)
            section = ids[begin:begin+CHUNK]
            def compute():
                if not cpu:
                    return np.concatenate([label(engine, a.model, a.visits, table, paths, section[i:i+BATCH], a.seed)
                                           for i in range(0, len(section), BATCH)])
                jobs = [{"i":int(i), "moves":paths[table[i,3]][:table[i,4]]} for i in section]
                batch = subprocess.check_output(["node", HERE/"policy-search.mjs", data.rule, meta], input=json.dumps(jobs).encode())
                return np.array(json.loads(batch), np.int32)

            fill(path, version, begin, section, table[section], results[begin:begin+CHUNK], compute)
            write(out / "progress.json", dict(positions=begin+len(section), total=len(ids)))
            print(begin+len(section), "/", len(ids), round(perf_counter()-start, 1), "s", flush=True)
            if pause.exists():
                raise InterruptedError
    proof, counts = results[:, 0], results[:, 1:]
    frames = selected(data, ids)
    assert np.isin(proof, [-1, 0, 1, 2]).all()
    assert ((counts.sum(1) > 0) & (counts.sum(1) <= (2*a.visits+a.extra if cpu else a.visits))).all()
    assert not counts[(frames[:, :81] & 4) == 0].any()
    policy, unique = symmetrize(frames, counts.astype(np.float32), data.path)
    assert unique == len(ids)
    meta = dict(positions=len(ids), families=len(np.unique(table[ids, 7])),
                games=len(np.unique(table[ids, 3])), solved=int((proof != 2).sum()),
                multiple=int(((counts > 0).sum(1) > 1).sum()), votes=int(counts.sum()))
    write(out / "summary.json", meta)
    tmp = out / "labels.tmp.npz"
    np.savez(tmp, ids=ids, proof=proof, policy=policy, digest=data.digest)
    tmp.replace(out / "labels.npz")
    for path in chunks:
        path.unlink()
    return meta
