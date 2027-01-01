import torch
from torch import nn
from graph_spec import GRAPH


HEADS = GRAPH["architectures"]["graph-v1"]["messageHeads"]


class Block(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.norm = nn.LayerNorm(width)
        self.message = nn.Linear(width, width)
        self.update = nn.Sequential(nn.Linear(2 * width, width), nn.SiLU(), nn.Linear(width, width))

    def forward(self, x, adjacency):
        _, size, width = x.shape
        with torch.autocast("cuda", enabled=False):
            z = torch.nn.functional.layer_norm(
                x, self.norm.normalized_shape, self.norm.weight.to(x.dtype), self.norm.bias.to(x.dtype), self.norm.eps)
        project, activate, out = self.update
        # 将更新矩阵按自身和邻居拆开。自身项与发出的消息共用一次投影，按通道排布以免搬移整批特征。
        weight = torch.cat((self.message.weight, project.weight[:, :width]))
        bias = torch.cat((self.message.bias, project.bias))
        v, local = torch.addmm(bias[:, None], weight, z.flatten(0, 1).T).chunk(2)
        messages = torch.bmm(v.reshape(HEADS, -1, size), adjacency)
        y = torch.addmm(local, project.weight[:, width:], messages.reshape(width, -1))
        return x + out(activate(y).T).reshape_as(x)


class ValueNet(nn.Module):
    def __init__(self, width=64, depth=5):
        super().__init__()
        self.project = nn.Linear(GRAPH["width"], width)
        self.relations = nn.Parameter(torch.randn(10, depth * HEADS) * 0.3)
        self.blocks = nn.ModuleList(Block(width) for _ in range(depth))
        self.readout = nn.Sequential(nn.LayerNorm(4 * width), nn.Linear(4 * width, width), nn.SiLU(), nn.Linear(width, 3))

    def encode(self, nodes, edges):
        size = nodes.shape[1]
        src, dst, kind = edges.long().unbind(1)
        weights = self.relations[kind].T
        # 同一格可以同时属于、指向同一宫，不能覆盖重边。
        adj = weights.new_zeros(weights.size(0), size * size).scatter_add(
            1, (src * size + dst)[None].expand_as(weights), weights)
        adj = adj.reshape(len(self.blocks), HEADS, size, size)

        xy = nodes[:, :, 6:8].abs()
        coords = torch.cat((xy.amax(-1, keepdim=True), xy.amin(-1, keepdim=True)), -1)
        x = self.project(torch.cat((nodes[:, :, :6], coords, nodes[:, :, 8:]), -1))
        adj = adj.to(x.dtype)
        for i, block in enumerate(self.blocks):
            x = block(x, adj[i])
        return x

    def value(self, nodes, x):
        board = nodes[:, :, 1:2]
        legal = nodes[:, :, 0:1] * nodes[:, :, 10:11]
        def pool(mask):
            return ((mask * x).sum(1) / mask.sum(1).clamp(min=1)).to(x.dtype)

        maximum = torch.where(board.bool(), x, -1e4).amax(1)
        return self.readout(torch.cat((x[:, -1], pool(board), maximum, pool(legal)), -1))

    def forward(self, nodes, edges):
        return self.value(nodes, self.encode(nodes, edges))


class DualNet(ValueNet):
    def __init__(self, width=64, depth=5):
        super().__init__(width, depth)
        self.policy = nn.Sequential(
            nn.LayerNorm(4 * width), nn.Linear(4 * width, width), nn.SiLU(),
            nn.Linear(width, width // 2), nn.SiLU(), nn.Linear(width // 2, 1, bias=False))

    def forward(self, nodes, edges, cells):
        x = self.encode(nodes, edges)
        # 图接口 1 每格的前四条边依次连接所属宫和指向宫，各含反向边。
        source = x.index_select(1, cells)
        home = x.index_select(1, edges[4 * cells, 1])
        target = x.index_select(1, edges[4 * cells + 2, 1])
        context = x[:, -1:].expand_as(source)
        features = torch.cat((source, home, target, context), -1)
        return self.value(nodes, x), self.policy(features).squeeze(-1)
