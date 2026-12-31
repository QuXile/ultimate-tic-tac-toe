"""用已有逐着证明构造价值标签，不在子局面上猜测对方的策略。"""
import numpy as np
import torch

from data import Dataset
from selfplay import candidate_frames
from solve import distinct_branches
from targets import solved
from workspace import folder, read, write


def proven_children(labels, ends, plies):
    """原落子方的胜、和、负为 1、2、3。落子后从对方视角标为 2、1、0。"""
    legal = labels != 0
    if not np.array_equal(ends >= 0, legal):
        raise ValueError("重放合法着与求解结果不一致")
    terminal = ends > 0
    result = np.where(ends == 3, 2, np.where(ends == (plies[:, None] % 2 + 1), 1, 3))
    if not np.array_equal(result[terminal], labels[terminal]):
        raise ValueError("直接终局与求解结果不一致")
    return 3 - labels[ends == 0]


def derive(job):
    cfg = job["config"]
    data = Dataset(folder(cfg["dataset"]), "cpu")
    torch.set_num_threads(3)
    batches = []
    summary = {}
    for key in cfg["solved"]:
        path = folder(key)
        if read(path / "config.json").get("extra"):
            raise ValueError("派生局面需要可从原谱重放的直接求解标签")
        ids, frames, _, _, critical, labels = solved(path, data)
        if not critical.any():
            continue
        indices = ids[critical].numpy()
        parents = frames[critical].numpy()
        if not np.array_equal(data.packed("train")[indices].numpy(), parents):
            raise ValueError("训练分区的父局面与求解结果不一致")
        ends, plies, packed = candidate_frames(data, "train", indices, parents)
        values = proven_children(labels[critical].numpy(), ends, plies)
        row, move = np.nonzero(ends == 0)
        batches.append((packed, values, indices[row], move.astype(np.uint8)))
        summary[key] = dict(parents=len(indices), children=len(packed), terminal=int((ends > 0).sum()))
    if not batches:
        raise ValueError("没有可区分着法优劣的父局面")
    frames, values, parents, moves = (np.concatenate(items) for items in zip(*batches, strict=True))
    del batches
    # 与求解扩展分支共用对称去重。额外隔离留出局面之后的全部合法走法。
    keep = distinct_branches(data.path, frames, np.ones(len(values), bool), cfg.get("exclude", []),
                             protect_children=True)
    if not keep.any():
        raise ValueError("去重和隔离后没有可用子局面")
    out = folder(job["id"])
    path = out / "values.tmp.npz"
    np.savez(path, digest=data.digest, split="train", frames=frames[keep], values=values[keep],
             parents=parents[keep], moves=moves[keep])
    path.replace(out / "values.npz")
    result = dict(total=len(values), kept=int(keep.sum()), wdl=np.bincount(values[keep], minlength=3).tolist(),
                  sources=summary)
    write(out / "summary.json", result)
    return result
