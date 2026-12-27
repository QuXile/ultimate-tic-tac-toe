import json
import subprocess
from contextlib import ExitStack
from time import perf_counter
from types import SimpleNamespace

import numpy as np

from data import Dataset
from workspace import folder, read, write, HERE
from selfplay import Engine

BATCH = 256
CHUNK = 2048


def symmetrize(boards, both, dataset):
    maps = np.asarray(read(dataset / "d4.json"))
    sums = np.zeros_like(both)
    keys = []
    for m in maps:
        b = boards[:, np.r_[m, 81 + m[:9] % 9]]
        keys.append(np.ascontiguousarray(b).view("S90").ravel())
        same = (b == boards).all(1)
        sums[same] += both[same][:, :, m]
    # 相同局面的八个变换共用一行；有自对称的局面均分等价着。
    canonical = np.sort(np.stack(keys), axis=0)[0]
    return sums / sums.sum(2, keepdims=True), len(np.unique(canonical))


def pick(data, seed, quota):
    rng = np.random.default_rng(seed)
    table = data.table("train")
    game, ply, _, _, group = table[:, 3:].T
    packed = data.packed("train").numpy()
    legal = (packed[:, :81] & 4).sum(1) >= 3*4
    scores = packed[:, 92:].view(np.float32)[:, 21:23]
    close = (np.abs(scores[:, 0]-scores[:, 1])*72 < 1.1) if data.rule == 'local-lines' else legal
    used = np.zeros(1+game.max(), np.int32)
    families = np.zeros(1+group.max(), np.int32)
    result = []
    for lower, upper in ((6, 16), (17, 26), (27, 36), (37, 46)):
        rows = []
        mask = (ply >= lower) & (ply <= upper) & legal & close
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
    data = Dataset(folder(a.dataset))
    table = data.table("train")
    paths = read(data.path / "paths.json")
    ids = pick(data, a.seed, a.per_stage)
    cpu = a.model == "mcts"
    if not 1 <= a.visits <= (4000000 if cpu else 4096):
        raise ValueError("搜索量超出支持范围")
    config = dict(job["config"], digest=data.digest)
    meta = out / "config.json"
    if meta.exists() and read(meta) != config:
        raise ValueError("待续标的搜索参数或输入已改变")
    write(meta, config)
    pause = out / "pause"
    start = perf_counter()
    parts, chunks = [], []
    with ExitStack() as stack:
        if not cpu:
            engine = Engine(BATCH, stack, Dataset(data.path, "cuda"), {a.model:a.role})
        for begin in range(0, len(ids), CHUNK):
            path = out / f"{begin:06d}.npy"
            chunks.append(path)
            section = ids[begin:begin+CHUNK]
            if path.exists():
                result = np.load(path)
            elif cpu:
                jobs = [{"i":int(i), "moves":paths[table[i,3]][:table[i,4]]} for i in section]
                batch = subprocess.check_output(["node", HERE/"policy-search.mjs", data.rule, meta], input=json.dumps(jobs).encode())
                result = np.array(json.loads(batch), np.int32)
            else:
                result = np.concatenate([label(engine, a.model, a.visits, table, paths, section[i:i+BATCH], a.seed)
                                         for i in range(0, len(section), BATCH)])
            if not path.exists():
                tmp = path.with_suffix(".tmp.npy")
                np.save(tmp, result)
                tmp.replace(path)
            assert result.shape == (len(section), 82)
            parts.append(result)
            write(out / "progress.json", dict(positions=begin+len(section), total=len(ids)))
            print(begin+len(section), "/", len(ids), round(perf_counter()-start, 1), "s", flush=True)
            if pause.exists():
                raise InterruptedError
    results = np.concatenate(parts)
    proof, counts = results[:, 0], results[:, 1:]
    frames = data.packed("train").numpy()[ids, :90]
    assert np.isin(proof, [-1, 0, 1, 2]).all()
    assert ((counts.sum(1) > 0) & (counts.sum(1) <= (2*a.visits+a.extra if cpu else a.visits))).all()
    assert not counts[(frames[:, :81] & 4) == 0].any()
    policy, unique = symmetrize(frames, counts[:, None].astype(np.float32), data.path)
    assert unique == len(ids)
    meta = dict(positions=len(ids), families=len(np.unique(table[ids, 7])),
                games=len(np.unique(table[ids, 3])), solved=int((proof != 2).sum()),
                multiple=int(((counts > 0).sum(1) > 1).sum()), votes=int(counts.sum()))
    write(out / "summary.json", meta)
    tmp = out / "labels.tmp.npz"
    np.savez(tmp, ids=ids, proof=proof, policy=policy[:, 0], digest=data.digest)
    tmp.replace(out / "labels.npz")
    for path in chunks:
        path.unlink()
    return meta
