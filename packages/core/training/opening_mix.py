import json
from collections import Counter

import numpy as np

from workspace import read


def opening_schedule(scoring, temperature, until):
    base = [temperature, until]
    if scoring:
        return {"preset": base, "all": base}
    return {"natural": base, "wide": [min(5., round(1.35*temperature, 8)), (until+1)//2],
            "balanced": [min(5., round(1.1*temperature, 8)), (3*until+2)//4]}


class OpeningMix:
    """分层只按编号和走法决定。拒收重复棋谱时不读取胜负。"""

    def __init__(self, batch, log, data, schedule):
        self.schedule = schedule
        plan = read(log.parent / "sampling.json")
        self.preset = plan["preset"]
        self.sampling = np.zeros((batch, 2), np.float32)
        self.maps = [bytes(m) + bytes(175) for m in read(data / "d4.json")]
        self.orbits = sorted({tuple(sorted(set(m[i] for m in self.maps))) for i in range(81)})
        assert len(self.orbits) == 15
        self.excluded = {self.family(bytes(p[:6])) for p in plan["excluded"]}
        self.paths = set()
        self.families = Counter()
        self.retries = Counter()
        if log.exists():
            with log.open("rb") as f:
                for line in f:
                    if not self.accept(json.loads(line)):
                        raise ValueError("已有自弈日志含重复棋谱或过量开局")

    def family(self, six):
        variants = (six.translate(m) for m in self.maps)
        return min((bytes(sorted(p[::2])), bytes(sorted(p[1::2])), p[-1] % 9) for p in variants)

    def start(self, slot, i, seed):
        block, kind = divmod(i, 5)
        attempt = self.retries[i]
        if attempt >= 256:
            raise RuntimeError("该开局层无法补足，请核查采样配置")
        seed = (seed + attempt*0x85ebca6b) & 0xffffffff
        if self.preset and kind < 3:
            prefix, layer = [self.preset[(block*3 + kind) % len(self.preset)]], "preset"
        elif not self.preset and kind < 2:
            prefix, layer = [], ("natural", "wide")[kind]
        else:
            index = block*2 + kind-3 if self.preset else block*3 + kind-2
            turn, group = divmod(index, len(self.orbits))
            orbit = self.orbits[group]
            prefix, layer = [orbit[turn % len(orbit)]], "all" if self.preset else "balanced"
        self.sampling[slot] = self.schedule[layer]
        return prefix, seed, layer

    def accept(self, game, *, opening=False):
        path = bytes(game["prefix"] + game["moves"])
        key = min(path.translate(m) for m in self.maps)
        family = self.family(path[:6])
        if family in self.excluded or key in self.paths or self.families[family] >= (8 if self.preset else 4):
            self.retries[game["id"]] += 1
            return False
        if not opening:
            self.paths.add(key)
            self.families[family] += 1
        return True
