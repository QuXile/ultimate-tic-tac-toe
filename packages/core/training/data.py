import numpy as np
import torch

from frames import FrameStore
from graph_spec import GRAPH
from networks.routes import RouteNet
from workspace import read


class Dataset(FrameStore):
    def __init__(self, path, device="cpu"):
        super().__init__(path)
        self.device = device
        self.cells = torch.arange(81, device=device, dtype=torch.int32)
        self.edges = torch.from_numpy(np.fromfile(self.path / "edges.i32", np.int32).reshape(self.spec["edges"], 3)).to(device)
        base = np.fromfile(self.path / "template.f32", np.float32).reshape(self.spec["nodes"], GRAPH["width"])
        self.template = torch.from_numpy(base).to(device)
        # 指引网络自行计算线型，只读取 81 格、9 宫和全局节点。图网络和导出仍用完整模板。
        self.route_template = torch.cat((self.template[:90], self.template[-1:]))
        self.lookup = ((torch.arange(32)[:, None] >> torch.arange(5)) & 1).float().to(device)
        self.frames = {}

    def packed(self, split, *, cache=True):
        if split in self.frames:
            return self.frames[split]
        # 训练集会追加局面。只为重复读取的基础分区保留缓存。
        n = len(self.table(split))
        frames = np.fromfile(self.path / f"{split}.bin", np.uint8).reshape(n, 200)
        packed = torch.from_numpy(frames).to(self.device)
        if cache:
            self.frames[split] = packed
        return packed

    def nodes(self, split, indices):
        indices = torch.as_tensor(indices, dtype=torch.long, device=self.device)
        return self.unpack(self.packed(split).index_select(0, indices))

    def unpack(self, packed, net=None):
        template = self.route_template if isinstance(net, RouteNet) else self.template
        nodes = template.expand(len(packed), -1, -1).clone()
        nodes[:, :90, 8:13] = self.lookup[packed[:, :90].long()]
        nodes[:, -1, 13:] = packed[:, 92:].view(torch.float32)
        return nodes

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
        x = data.unpack(chunk, net)
        if hasattr(net, "policy"):
            wdl, logits = net(x, data.edges, data.cells)
            policies.append(allowed(logits, x))
        else:
            wdl = net(x, data.edges)
        values.append(wdl.float())
    return torch.cat(values), torch.cat(policies) if policies else None
