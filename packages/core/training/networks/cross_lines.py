import torch

from .local_lines import scoring_features
from .routes import RouteNet


def spanning_lines():
    def cell(y, x):
        return 9 * (3 * (y // 3) + x // 3) + 3 * (y % 3) + x % 3

    rows = []
    for y in range(9):
        for x in range(9):
            for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
                if y + 2*dy >= 9 or not 0 <= x + 2*dx < 9:
                    continue
                ids = [cell(y + i*dy, x + i*dx) for i in range(3)]
                if ids[0] // 9 != ids[2] // 9:
                    rows.append(ids)
    return torch.zeros(len(rows), 81).scatter_(1, torch.tensor(rows), 1.)


class CrossNet(RouteNet):
    """3×3 跨宫连线。前 32 维描述总计分与指引，另 16 维区分线型与反击。"""

    def __init__(self, width=64, depth=5):
        super().__init__(48, width, depth)
        self.register_buffer("spanning", spanning_lines())

    def features(self, nodes, edges, cells):
        return scoring_features(nodes, edges, cells, self.lines, self.spanning)
