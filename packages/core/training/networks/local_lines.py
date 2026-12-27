import torch

from .routes import RouteNet


class LocalNet(RouteNet):
    """图接口 1，限于 3×3 宫内连线、同号指引、满宫即结算。"""

    def __init__(self, width=64, depth=5):
        super().__init__(32, width, depth)

    def features(self, nodes, edges, cells):
        me, other, legal = nodes.index_select(1, cells)[:, :, 8:11].reshape(-1, 9, 9, 3).unbind(-1)
        empty = 1 - me - other
        mine = me @ self.lines.T
        theirs = other @ self.lines.T
        patterns = torch.stack(((mine == 2) & (theirs == 0), (theirs == 2) & (mine == 0),
                                (mine == 1) & (theirs == 0), (theirs == 1) & (mine == 0),
                                (mine == 0) & (theirs == 0), (mine == 1) & (theirs == 1)), 2)
        a, b, make, stop, vacant, contested = (patterns.float() @ self.lines).float().unbind(2)
        gain, block = a * empty, b * empty
        # 只从局面推导战术特征。指回本宫时，取走最后一个空格也会立即结算。
        targets = edges.index_select(0, 4 * cells[:9] + 2)[:, 1] - 81
        loop = (targets[None] == cells[:9, None]).float()
        room = empty.sum(2)
        left = room.index_select(1, targets)[:, None] - loop * empty
        end = (left == 0).float() * empty
        margin = ((nodes[:, -1, 34] - nodes[:, -1, 35]) * 72).round()[:, None, None]
        first = nodes[:, -1, 13, None, None]
        ply = nodes[:, -1, 36:38].sum(1)[:, None, None]
        score = margin + gain
        fields = (
            me, other, empty, legal, loop, gain, block, make, stop, vacant, contested,
            room[:, :, None] / 9, left / 9, (left == 1).float(), (room[:, :, None] == 1).float(),
            end, end * (score > 0), end * (score == 0) * (1-first), first, margin / 3, ply,
            gain.amax(2)[:, None], block.amax(2)[:, None], gain.sum(2)[:, None], block.sum(2)[:, None],
            gain.amax(2)[:, :, None], block.amax(2)[:, :, None],
            me.transpose(1, 2), other.transpose(1, 2), gain.transpose(1, 2), block.transpose(1, 2),
            (end * block).amax(2)[:, None],
        )
        return torch.stack([f.expand_as(legal) for f in fields], -1), legal
