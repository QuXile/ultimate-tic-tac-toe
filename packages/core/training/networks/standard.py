import torch

from .routes import RouteNet


class StandardNet(RouteNet):
    """3×3 标准规则。同号指引，宫内首线定归属，满宫或已归属时改为自由选宫。"""

    def __init__(self, width=64, depth=5):
        super().__init__(72, width, depth)

    def lines_at(self, mine, other, empty):
        lines = self.lines
        x, o, e = (v @ lines.T for v in (mine, other, empty))
        patterns = torch.stack(((x == 2) & (e == 1), (o == 2) & (e == 1),
                                (x == 1) & (e == 2), (o == 1) & (e == 2), e == 3), -2)
        a, b, make, stop, vacant = (patterns.float() @ lines).float().unbind(-2)
        # 双线共用一个空格仍只有一个可得手的位置。中立满宫不计为空位。
        win, defend = (a > 0) * empty, (b > 0) * empty
        # 排除已有胜点所在的线，避免重复计算下一手可取的不同格。
        new = ((x == 1) & (e == 2) & ((win @ lines.T) == 0)).float() @ lines
        counter = ((o == 1) & (e == 2) & ((defend @ lines.T) == 0)).float() @ lines
        return win, defend, make*empty, stop*empty, vacant*empty, new*empty, counter*empty

    def features(self, nodes, edges, cells):
        targets = edges.index_select(0, 4 * cells[:9] + 2)[:, 1] - 81
        loop = (targets[None] == cells[:9, None]).float()
        owned, rival, active, closed = nodes[:, 81:90, 8:12].unbind(-1)
        opened = 1 - closed
        mine, other, legal = nodes.index_select(1, cells)[:, :, 8:11].reshape(-1, 9, 9, 3).unbind(-1)
        mine = mine * opened[:, :, None]
        other = other * opened[:, :, None]
        empty = opened[:, :, None] - mine - other
        take, block, build, stop, clear, plus, minus = self.lines_at(mine, other, empty)
        goal, danger, grow, shield, space, extend, prevent = self.lines_at(owned, rival, opened)
        room, wins, losses = (x.sum(2) for x in (empty, take, block))
        claim, risk = goal * wins, danger * losses

        def home(x):
            return x[:, :, None]

        def dest(x):
            return x.index_select(1, targets)[:, None]

        def back(x):
            return x.transpose(1, 2)

        shut = empty * ((take > 0) | (home(room) == 1))
        free = empty * ((dest(closed) > 0) | (loop * shut > 0))
        win = take * home(goal)
        remains = empty - shut
        our_next = (home(wins) + plus) * remains
        their_next = (home(losses) - block) * remains
        # 先更新本宫，再判断是否自由选宫。回指本宫时刚刚占掉的格已不能用于反击。
        fixed = empty - free
        left = fixed * (dest(room) - loop)
        theirs = fixed * (dest(losses) - loop * block)
        ours = fixed * (dest(wins) - loop * take + loop * plus)
        anywhere = risk.sum(1)[:, None, None] - home(risk) * shut - block * home(danger) * remains
        lose = (1 - win) * ((theirs * dest(danger) + free * anywhere) > 0)
        send_free = (empty * dest(closed)).sum(2)
        to_win = (empty * dest(claim)).sum(2)
        to_loss = (empty * dest(risk)).sum(2)
        future = ((owned @ self.lines.T) == 1) & ((opened @ self.lines.T) == 2)
        partners = (self.lines.T * future.float()[:, None]) @ self.lines
        threat = (partners * opened[:, None] * (wins > 0)[:, None]).sum(2)

        boards = (owned, rival, opened, active, room / 9, goal, danger, grow, shield, space,
                  extend, prevent, wins, losses, claim, risk)
        fields = (
            mine, other, empty, legal, loop, take, block, build, stop, clear,
            plus, minus, our_next, their_next, (our_next >= 2).float(), (their_next >= 2).float(),
            back(mine), back(other), back(empty), back(take), back(block),
            shut, free, win, lose, left / 9, (left == 1).float(), theirs, ours,
            take * home(threat - (wins > 0)*grow),
            dest(send_free)/9, dest(to_win), dest(to_loss), partners * (1-loop) * empty,
            dest(danger)*back(block), home(goal)*block, home(danger)*take,
            opened.sum(1)[:, None, None] / 9, nodes[:, -1, 13, None, None], nodes[:, -1, 38, None, None],
            *map(home, boards), *map(dest, boards),
        )
        return torch.stack([f.expand_as(legal) for f in fields], -1), legal
