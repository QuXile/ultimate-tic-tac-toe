"""只读局面、分区索引与逐着证明。CPU 数据准备无需加载训练环境。"""
import numpy as np

from graph_spec import GRAPH
from workspace import read


class FrameStore:
    def __init__(self, path):
        self.path = path
        self.info = read(path / "dataset.json")
        self.rule = path.parent.parent.name
        self.spec = GRAPH["rules"].get(self.rule)
        if (not self.spec or self.info["version"] != 1 or self.spec["corpus"] != self.info["plan"]["rule"]
                or self.info["plan"]["graph"] != GRAPH["version"]):
            raise ValueError("规则或局面编码版本不一致")
        self.digest = self.info["digest"]
        self.tables = {}

    def table(self, split):
        if split not in self.tables:
            n = self.info["stats"][split]["positions"]
            self.tables[split] = np.memmap(self.path / f"{split}.i32", np.int32, "r").reshape(n, 8)
        return self.tables[split]


def frame_rows(dataset, split):
    return np.memmap(dataset / f"{split}.bin", np.uint8, "r").reshape(-1, 200)


def proof_results(labels, legal):
    if (labels.dtype.kind not in "iu" or (labels > 3).any() or (labels < 0).any()
            or not np.array_equal(labels != 0, legal)):
        raise ValueError("穷举未覆盖所有合法着或标签无效")
    best = np.where(labels, labels, 4).min(1)
    if (best == 4).any():
        raise ValueError("求解标签含无合法着的局面")
    return best, labels.max(1) > best


def solved_rows(path, data, split="train"):
    if read(path / "config.json")["split"] != split:
        raise ValueError(f"求解标签不属于 {split} 分区")
    with np.load(path / "positions.npz") as source:
        if data.digest != str(source["digest"]):
            raise ValueError("求解结果与局面不匹配")
        ids, frames, labels = source["ids"], source["frames"], source["labels"]
    if ids.ndim != 1 or frames.shape != (len(ids), 200) or labels.ndim != 2 or len(labels) != len(ids):
        raise ValueError("求解帧、索引和标签尺寸不一致")
    if ids.dtype.kind not in "iu" or (ids < 0).any() or frames.dtype != np.uint8:
        raise ValueError("求解索引或局面编码无效")
    legal = (frames[:, :81] & 4) != 0
    if labels.shape[1] == 9:
        boards = legal.reshape(-1, 9, 9)
        if data.rule != "local-lines" or (boards.any(2).sum(1) > 1).any():
            raise ValueError("九格答案只适用于唯一目标宫")
        # 展开后再校验会遮掉非法格上的多余答案。
        best, critical = proof_results(labels, boards.any(1))
        labels = np.where(boards, labels[:, None, :], 0).reshape(-1, 81)
    else:
        best, critical = proof_results(labels, legal)
    return ids, frames, labels, best, critical
