import torch
from torch import nn
from torch.nn.functional import silu


def triples():
    lines = torch.zeros(8, 9)
    for i, row in enumerate(("012", "345", "678", "036", "147", "258", "048", "246")):
        lines[i, [int(c) for c in row]] = 1
    return lines


class RouteBlock(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.norm = nn.LayerNorm(width)
        self.pair = nn.Linear(width, width * 2)
        self.board = nn.Sequential(nn.Linear(width * 3, width), nn.SiLU(), nn.Linear(width, width * 2))
        self.mix = nn.Linear(width, width)

    def forward(self, x):
        z = self.norm(x)
        here, back = self.pair(z).chunk(2, -1)
        # 每个宫聚合本宫走法和所有指向它的格。交换宫、格轴就是回指原宫的应手。
        info = torch.cat((z.mean(2), z.amax(2), z.mean(1)), -1)
        home, target = self.board(info).chunk(2, -1)
        y = here + back.transpose(1, 2) + home[:, :, None] + target[:, None]
        return x + self.mix(silu(y))


class RouteNet(nn.Module):
    def __init__(self, channels, width, depth):
        super().__init__()
        self.register_buffer("lines", triples())
        self.project = nn.Linear(channels, width)
        self.blocks = nn.Sequential(*(RouteBlock(width) for _ in range(depth)))
        self.readout = nn.Sequential(nn.LayerNorm(4 * width), nn.Linear(4 * width, 2 * width),
                                     nn.SiLU(), nn.Linear(2 * width, 3))
        self.policy = nn.Sequential(nn.LayerNorm(width), nn.Linear(width, width), nn.SiLU(),
                                    nn.Linear(width, 1, bias=False))

    def forward(self, nodes, edges, cells):
        features, legal = self.features(nodes, edges, cells)
        x = self.blocks(self.project(features)).flatten(1, 2)
        mask = legal.reshape(-1, 81, 1)
        avg = (mask * x).sum(1) / mask.sum(1).clamp(min=1)
        best = x.masked_fill(mask == 0, -1e4).amax(1)
        summary = torch.cat((x.mean(1), x.amax(1), avg, best), 1)
        return self.readout(summary), self.policy(x).squeeze(-1)
