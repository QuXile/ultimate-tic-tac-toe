import numpy as np
import torch

from workspace import read

BATCH = 128

class Dataset:
    def __init__(self, path, device="cpu"):
        self.path = path
        self.device = device
        self.info = read(path / "dataset.json")
        self.rule, nodes, edges = {
            "standard-default": ("standard", 171, 822),
            "scoring-uttt": ("local-lines", 163, 774),
            "scoring-cross-balanced": ("cross-lines", 315, 1686),
        }[self.info["plan"]["rule"]]
        if self.info["version"] != 1 or self.rule != path.parent.parent.name:
            raise ValueError("规则或局面编码版本不一致")
        self.cells = torch.arange(81, device=device, dtype=torch.int32)
        self.digest = self.info["digest"]
        self.edges = torch.from_numpy(np.fromfile(self.path / "edges.i32", np.int32).reshape(edges, 3)).to(device)
        base = np.fromfile(self.path / "template.f32", np.float32).reshape(nodes, 40)
        self.template = torch.from_numpy(base).to(device)
        self.lookup = ((torch.arange(32)[:, None] >> torch.arange(5)) & 1).float().to(device)
        self.frames = {}
        self.tables = {}

    def table(self, split):
        if split not in self.tables:
            n = self.info["stats"][split]["positions"]
            self.tables[split] = np.memmap(self.path / f"{split}.i32", np.int32, "r").reshape(n, 8)
        return self.tables[split]

    def packed(self, split):
        # 每局面仅 200 字节。保留压缩表，按批在目标设备上还原节点。
        if split not in self.frames:
            n = len(self.table(split))
            frames = np.fromfile(self.path / f"{split}.bin", np.uint8).reshape(n, 200)
            self.frames[split] = torch.from_numpy(frames).to(self.device)
        return self.frames[split]

    def nodes(self, split, indices):
        indices = torch.as_tensor(indices, dtype=torch.long, device=self.device)
        return self.unpack(self.packed(split).index_select(0, indices))

    def unpack(self, packed):
        nodes = self.template.expand(len(packed), -1, -1).clone()
        nodes[:, :90, 8:13] = self.lookup[packed[:, :90].long()]
        nodes[:, -1, 13:] = packed[:, 92:].view(torch.float32)
        return nodes

    def batches(self, split):
        for ids in torch.arange(len(self.packed(split)), device=self.device).split(BATCH):
            yield self.nodes(split, ids)

    def labels(self, split):
        counts = self.table(split)[:, :3]
        if not len(counts) or (counts < 0).any() or (counts.sum(1) != 1).any():
            raise ValueError(f"{split} 必须保留逐局胜和负标签")
        return counts.argmax(1)

    def training_targets(self):
        counts = self.table("train")[:, :3].astype(np.float32)
        n = counts.sum(1)
        if not len(n) or (counts < 0).any() or (n < 1).any():
            raise ValueError("训练集胜和负计数异常")
        # 全量频数决定软标签，单个局面的训练权重另行封顶。
        probabilities = counts / n[:, None]
        weights = np.minimum(n, self.info["cap"])
        weights /= weights.mean()
        return torch.from_numpy(probabilities).to(self.device), torch.from_numpy(weights).to(self.device)

    def moves(self, split):
        paths = read(self.path / "paths.json")
        return np.array([paths[i][ply] for i, ply in self.table(split)[:, 3:5]])


def allowed(logits, nodes):
    return logits.float().masked_fill(nodes[:, :81, 10] == 0, -1e4)


@torch.no_grad()
def predict(net, data, frames, batch=256):
    net.eval()
    values, policies = [], []
    for chunk in frames.split(batch):
        x = data.unpack(chunk)
        if hasattr(net, "policy"):
            wdl, logits = net(x, data.edges, data.cells)
            policies.append(allowed(logits, x))
        else:
            wdl = net(x, data.edges)
        values.append(wdl.float())
    return torch.cat(values), torch.cat(policies) if policies else None
