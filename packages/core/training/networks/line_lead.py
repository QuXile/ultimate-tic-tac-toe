import torch

from .local_lines import line_patterns
from .routes import RouteNet


class LeadNet(RouteNet):
    """连线数领先。已归属的宫仍可进，追平时先解除归属，严格领先才占宫。"""

    def __init__(self, width=64, depth=5):
        super().__init__(64, width, depth)

    def features(self, nodes, edges, cells):
        targets = edges.index_select(0, 4 * cells[:9] + 2)[:, 1] - 81
        loop = (targets[None] == cells[:9, None]).float()
        owned, rival, active = nodes[:, 81:90, 8:11].unbind(-1)
        mine, other, legal = nodes.index_select(1, cells)[:, :, 8:11].reshape(-1, 9, 9, 3).unbind(-1)
        empty = 1 - mine - other
        room = empty.sum(2)
        x, o = mine @ self.lines.T, other @ self.lines.T
        a, b, make, stop, vacant, contested = line_patterns(x, o, self.lines).unbind(2)
        gain, block = a * empty, b * empty
        mx, mo = (x == 3).float().sum(2), (o == 3).float().sum(2)
        margin = mx - mo

        def home(v):
            return v[:, :, None]

        def dest(v):
            return v.index_select(1, targets)[:, None]

        # 3×3 单宫从落后到领先必须经过平局。成线也可能只解除对方归属。
        after = home(margin) + gain
        take = (after > 0).float() - home(owned)
        erase = home(rival) - (after < 0).float()
        counter = (block > home(margin)).float() - home(rival)
        deny = home(owned) - (block < home(margin)).float()
        swing, prevent = take + erase, counter + deny
        goal = ((owned @ self.lines.T == 2).float() @ self.lines).float()
        pairs = (rival @ self.lines.T == 2).float()
        danger = (pairs @ self.lines).float()
        score = (owned - rival).sum(1)[:, None, None]
        last = (room.sum(1) == 1)[:, None, None] * empty
        win = ((take * home(goal) > 0) | ((last > 0) & (score + swing > 0))).float()
        left = dest(room) - loop * empty
        free = (left == 0) * empty * (1 - last) * (1 - win)

        # 回指时扣掉刚用的格，按着后的分差判断对方能否夺宫。
        reply = torch.where(loop.bool(), (block * (1 - loop)).amax(2)[:, None], dest(block.amax(2)))
        delta = dest(margin) + loop * gain
        attack = ((reply > delta) & (delta >= 0)).float() * (empty - free - last) * (1 - win)
        # 每条缺一宫的线只有一个制胜目标。追平会拆线，占宫或堵住唯一一格会封住目标。
        threats = pairs[:, :, None] * self.lines * counter.amax(2)[:, None]
        through = self.lines.T @ threats
        cuts = (swing > 0) | ((counter > 0) & (home(counter.sum(2)) == 1))
        risk = attack * (dest(threats.sum(1)) - erase * through.index_select(2, targets))
        risk += free * (threats.sum((1, 2), keepdim=True) - cuts * through.sum(2, keepdim=True))
        boards = (owned, rival, active, room / 9, mx, mo, margin, goal, danger,
                  take.sum(2), counter.sum(2), swing.amax(2), prevent.amax(2), (room == 1).float())
        fields = (
            mine, other, empty, legal, loop, gain, block, make, stop, vacant, contested,
            take, erase, counter, deny, swing, prevent, after, last, win, free, left / 9,
            (left == 1).float(), reply, attack, risk,
            *(v.transpose(1, 2) for v in (mine, other, empty, take, counter, swing)),
            score / 3, nodes[:, -1, 13, None, None], nodes[:, -1, 38, None, None],
            room.sum(1)[:, None, None] / 81,
            *map(home, boards), *map(dest, boards),
        )
        return torch.stack([f.expand_as(legal) for f in fields], -1), legal
