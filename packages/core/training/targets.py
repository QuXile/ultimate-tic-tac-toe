import math
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import torch

from data import predict
from frames import solved_rows
from networks import calibrated, load
from workspace import folder, read


TARGET_BATCH = 65_536


def solved(path, data, split="train"):
    return proof_tensors(data, solved_rows(path, data, split))


def proof_tensors(data, rows):
    ids, frames, q, best, critical = (torch.as_tensor(v, device=data.device) for v in rows)
    values = torch.nn.functional.one_hot(best.long()-1, 3).float()
    policy = best[:, None] == q
    policy = policy / policy.sum(1, keepdim=True)
    return ids, frames, values, policy, critical, q


def proof_batches(path, data):
    # 直接标注只更新已有行，分块核对，避免把整份棋盘和浮点策略再放一遍显存。
    rows = solved_rows(path, data)
    for start in range(0, len(rows[0]), TARGET_BATCH):
        yield proof_tensors(data, (r[start:start + TARGET_BATCH] for r in rows))


def selfplay_targets(data, folder):
    meta = read(folder / "meta.json")
    if meta["old_digest"] != data.digest:
        raise ValueError("自弈数据与原训练分区不同")
    n = meta["n"]

    def tensor(file, dtype, width):
        return torch.from_numpy(np.fromfile(folder / file, dtype).reshape(n, width)).to(data.device)

    frames = tensor("train.bin", np.uint8, 200)
    outcomes = tensor("wdl.f32", np.float32, 3)
    visits = tensor("policy.f32", np.float32, 81)
    counts = tensor("counts.i32", np.int32, 2)
    legal = (frames[:, :81] & 4) != 0
    assert counts[:, 0].sum() == meta["totals"]["retained"]
    assert counts[:, 1].sum() == meta["totals"]["policy"]
    assert torch.allclose(outcomes.sum(1), torch.ones(n, device=data.device))
    assert torch.allclose(visits.sum(1), (counts[:, 1] > 0).float())
    assert not ((visits != 0) & ~legal).any()
    return meta, frames, outcomes, visits, counts


def without_proven(data, packed, ids, frames):
    # 教师棋谱是原始朝向，自弈局面是规范朝向。重复时保留逐着已证明的教师局面。
    boards = packed[ids, :90].cpu().numpy()
    variants = set()
    for transform in read(data.path / "d4.json"):
        order = np.r_[transform, 81 + np.array(transform[:9]) % 9]
        variants.update(row.tobytes() for row in boards[:, order])
    keep = np.fromiter((row.tobytes() not in variants for row in frames[:, :90].cpu().numpy()), bool, len(frames))
    if (~keep).sum() != len(ids):
        raise ValueError("已求解局面与自弈重复表不符")
    return torch.as_tensor(keep, device=data.device)


@torch.no_grad()
def correct_policy(policies, ids, optimal, critical):
    ids, optimal = ids[critical], optimal[critical]
    played = policies[ids] * (optimal > 0)
    total = played.sum(1, keepdim=True)
    mixed = .85 * played / total.clamp_min(1e-8) + .15 * optimal
    policies[ids] = torch.where(total > 0, mixed, optimal)


def policy_loss(logits, target, optimal_weight=None):
    imitation = torch.nn.functional.cross_entropy(logits, target, reduction="none")
    if optimal_weight is None:
        return imitation
    # 只有逐着全证且存在优劣的行才有权重。correct_policy 给每个最优着保留正概率，
    # 因此 target > 0 就是完整最优集合。将集合视为一个事件，不惩罚并列好棋之间的分配。
    eligible = (target > 0) | (optimal_weight == 0)[:, None]
    best = torch.logsumexp(logits.masked_fill(~eligible, -torch.inf), dim=1)
    return imitation + optimal_weight * (torch.logsumexp(logits, dim=1) - best)


def reference_scores(key, data, frames):
    # 只读取给定训练实验的原始网络，不用校准结果。预测仅选样，不进入标签。
    net, _ = load(key, "best", data.device)
    scores = []
    for chunk in frames.split(4096):
        logits, _ = predict(net, data, chunk, batch=512)
        prob = logits.softmax(1)
        scores.append(prob[:, 0] + .5 * prob[:, 1])
    return torch.cat(scores).cpu().numpy()


class SiblingPairs:
    """每个父局面在一轮中至多出现一次，取保留着法中最好和次好两档。"""

    def __init__(self, parents, values, start, count, reference=None):
        if parents.ndim != 1 or parents.shape != values.shape or not len(values) or (values > 2).any():
            raise ValueError("子局面来源与结果不匹配")
        if count <= 0 or count % 2:
            raise ValueError("成对训练的子局面数必须为正偶数")
        # 子局面轮到对方。对方负、和、胜依次是原落子方的优、中、劣。
        order = np.lexsort((2 - values, parents))
        p, v = parents[order], values[order]
        cuts = np.flatnonzero(np.r_[True, (p[1:] != p[:-1]) | (v[1:] != v[:-1])])
        first = np.r_[True, p[cuts[1:]] != p[cuts[:-1]]]
        better = np.flatnonzero(first[:-1] & ~first[1:])
        if count // 2 > len(better):
            raise ValueError(f"可配对的父局面只有 {len(better)} 个，请降低 successorSamples")
        groups = np.stack((better, better + 1), axis=1)
        self.count = count // 2
        self.indices = order + start
        self.begins = cuts[groups]
        self.ends = np.r_[cuts[1:], len(order)][groups]
        self.hard = None
        if reference is not None:
            if reference.shape != values.shape or not np.isfinite(reference).all():
                raise ValueError("参考网络的子局面估分无效")
            # 每一档中按对方预计得分升序。取优档里被低估的着法和劣档里被高估的着法。
            ranked = np.lexsort((reference, 2 - values, parents))
            hard = np.stack((self.ends[:, 0] - 1, self.begins[:, 1]), axis=1)
            self.hard = ranked[hard] + start

    def shuffle(self, rng, regular):
        selected = rng.choice(len(self.begins), self.count, replace=False)
        pairs = self.indices[rng.integers(self.begins[selected], self.ends[selected])]
        if self.hard is not None:
            # 先随机选父局面，再替换其中一半的配对。保留另一半及所有普通样本的随机顺序。
            half = (self.count + 1) // 2
            pairs[:half] = self.hard[selected[:half]]
        # 整对洗牌，批大小为偶数；普通样本多出的一个放到末尾。
        regular = rng.permutation(regular)
        split = len(regular) // 2 * 2
        blocks = np.concatenate((regular[:split].reshape(-1, 2), pairs))
        return np.r_[rng.permutation(blocks).ravel(), regular[split:]]


def sibling_loss(logits, ids, start):
    """相邻两行仅在同一已证父局面下比较。返回每对的损失之和。"""
    stop = len(logits) // 2 * 2
    wins, draws, losses = logits[:stop].unbind(1)
    half = draws - math.log(2)
    # 对方预计得分 W + D / 2 的对数几率。原落子方希望第一着交给对方的得分更低。
    odds = torch.logaddexp(wins, half) - torch.logaddexp(losses, half)
    error = torch.nn.functional.softplus(odds[::2] - odds[1::2])
    return (error * (ids[:stop:2] >= start)).sum()


@dataclass
class TrainingSet:
    frames: torch.Tensor
    values: torch.Tensor
    policies: torch.Tensor | None
    value_weight: torch.Tensor
    policy_weight: torch.Tensor
    optimal_weight: torch.Tensor | None
    order: Callable[[int], np.ndarray]
    size: int
    sibling_start: int | None

    def policy(self, ids):
        # 纯价值子局面的真实行号用于价值和配对，策略统一指向末尾的零行。
        if len(self.policies) < len(self.values):
            ids = ids.clamp_max(len(self.policies) - 1)
        return self.policies[ids]


def played_policy(data, cfg, n):
    path = folder(cfg["played"])
    meta = read(path / "labels.json")
    file = path / "policy.u32"
    if meta["digest"] != data.digest or meta["n"] != n or file.stat().st_size != n * 81 * 4:
        raise ValueError("实着标签与棋谱不匹配")
    # 分块转换整数票，避免主机同时保留整份整数和浮点数组。
    target = torch.empty((n + int("successors" in cfg), 81), device=data.device)
    with file.open("rb") as stream:
        for rows in target[:n].split(TARGET_BATCH):
            counts = np.fromfile(stream, np.uint32, count=rows.numel()).reshape(-1, 81)
            rows.copy_(torch.from_numpy(counts.astype(np.float32)))
    target[:n] /= target[:n].sum(1, keepdim=True)
    target[n:].zero_()
    return target


def training_set(data, cfg):
    packed = data.packed("train", cache=False)
    parts = [packed]
    values, weights = data.training_targets()
    weights = weights.pow(cfg["weight"])
    weights /= weights.mean()
    wv, wp = weights * cfg["valueWeight"], weights
    n = len(values)
    proved_rows = torch.zeros(n, device=data.device, dtype=torch.bool)
    policies = played_policy(data, cfg, n) if cfg["heads"] == "dual" else None
    for i, key in enumerate(cfg.get("teachers", [])):
        net, t = calibrated(key, "best", data.device)
        alpha = cfg["distill"] / len(cfg["teachers"])
        if not i:
            values.mul_(1-cfg["distill"])
            if policies is not None:
                policies.mul_(1-cfg["distill"])
        for start in range(0, n, 512):
            at = slice(start, start+512)
            v, p = predict(net, data, packed[at])
            values[at].add_((v / t["value"]).softmax(1), alpha=alpha)
            if policies is not None:
                policies[at].add_((p / t["policy"]).softmax(1), alpha=alpha)
        del net
    if cfg.get("search"):
        with np.load(folder(cfg["search"]) / "labels.npz") as rows:
            if str(rows["digest"]) != data.digest:
                raise ValueError("重搜分布与局面不匹配")
            ids = torch.as_tensor(rows["ids"], device=data.device)
            votes = torch.as_tensor(rows["policy" if "policy" in rows else cfg.get("target", "visits")], device=data.device)
            if "packed" in rows and not torch.equal(packed[ids], torch.as_tensor(rows["packed"],device=data.device)):
                raise ValueError("重搜局面错位")
            proof = torch.as_tensor(rows["proof"], device=data.device) if "proof" in rows else torch.full_like(ids, 2)
        proved = proof != 2
        proved_rows[ids[proved]] = True
        values[ids[proved]] = torch.nn.functional.one_hot(1-proof[proved].long(), 3).float()
        merged = .8*votes + .2*policies[ids]
        policies[ids] = torch.where(proved[:, None], votes, merged)
        wp[ids] = torch.where(proof == -1, 0., wp[ids]*2)
    pool = np.arange(n)
    size = n
    save_draw = torch.zeros_like(proved_rows)
    optimal = torch.zeros_like(proved_rows) if cfg.get("optimalWeight") else None
    for key in cfg.get("solved", []):
        path = folder(key)
        if read(path / "config.json").get("extra", 0):
            if cfg.get("mix") or len(values) > n:
                raise ValueError("扩展分支与自弈分开训练")
            ids, frames, v, p, critical, _ = solved(path, data)
            can_hold = critical & (v[:, 1] > 0)
            size += min(len(frames), cfg.get("branches", len(frames)))
            parts.append(frames)
            values = torch.cat((values, v))
            policies = torch.cat((policies[:n], p, policies[n:]))
            save_draw = torch.cat((save_draw, can_hold))
            if optimal is not None:
                optimal = torch.cat((optimal, critical))
            wp = torch.cat((wp, critical.float()))
            wv = torch.cat((wv, torch.full_like(critical, cfg["valueWeight"], dtype=torch.float)))
        else:
            for ids, frames, v, p, critical, _ in proof_batches(path, data):
                if not torch.equal(frames, packed[ids]):
                    raise ValueError("求解局面错位")
                proved_rows[ids] = True
                save_draw[ids] = critical & (v[:, 1] > 0)
                if optimal is not None:
                    optimal[ids] = critical
                values[ids] = v
                correct_policy(policies, ids, p, critical)
    if "saveDrawWeight" in cfg:
        wp[save_draw] *= cfg["saveDrawWeight"]
    if cfg.get("mix"):
        path = folder(cfg["mix"])
        _, frames, v, p, counts = selfplay_targets(data, path)
        overlap = np.fromfile(path / "overlap.i32", np.int32)
        proven = proved_rows[overlap].cpu().numpy()
        if proven.any():
            keep = without_proven(data, packed, overlap[proven], frames)
            frames, v, p, counts = (t[keep] for t in (frames, v, p, counts))
        pool = np.setdiff1d(pool, overlap[~proven])
        size = len(pool) + len(frames)
        parts.append(frames)
        values = torch.cat((values, v))
        # 追加的自弈策略须与局面同序，纯价值子局面共用的零行始终留在末尾。
        policies = torch.cat((policies[:n], p, policies[n:]))
        w = counts.float().sqrt().clamp(max=4)
        if len(w):
            w /= w.mean(0).clamp_min(1e-8)
        if optimal is not None:
            optimal = torch.cat((optimal, torch.zeros(len(frames), dtype=torch.bool, device=data.device)))
        wp = torch.cat((wp, w[:, 1] * cfg.get("mixPolicy", 1)))
        wv = torch.cat((wv, w[:, 0] * cfg.get("mixValue", .55)))

    # 派生子局面只有胜和负真值，不能将父局面的策略、实着或最优集合当成它的走法。
    base, available, count = len(values), 0, 0
    siblings = None
    if cfg.get("successors"):
        with np.load(folder(cfg["successors"]) / "values.npz") as source:
            if str(source["digest"]) != data.digest or str(source["split"]) != "train":
                raise ValueError("子局面标签不属于当前训练分区")
            labels = source["values"]
            y = torch.as_tensor(labels, device=data.device)
            frames = torch.as_tensor(source["frames"], device=data.device)
            available = len(y)
            if not available or frames.shape != (available, 200):
                raise ValueError("子局面数量与标签不匹配")
            if "siblingWeight" in cfg:
                ref = cfg.get("siblingReference")
                scores = reference_scores(ref, data, frames) if ref else None
                siblings = SiblingPairs(source["parents"], labels, base, cfg["successorSamples"], scores)
        count = min(available, cfg.get("successorSamples", available))
        parts.append(frames)
        values = torch.cat((values, torch.nn.functional.one_hot(y.long(), 3).float()))
        weight = cfg["valueWeight"] * cfg.get("successorWeight", 1.)
        wv = torch.cat((wv, wv.new_full((available,), weight)))
        if policies is not None:
            wp = torch.cat((wp, wp.new_zeros(available)))
        if optimal is not None:
            optimal = torch.cat((optimal, optimal.new_zeros(available)))

    def order(epoch):
        rng = np.random.default_rng([cfg["seed"], epoch])
        if size == n and len(pool) == n and not count:
            return rng.permutation(n)
        extra = rng.choice(base-n, size-len(pool), replace=False)
        selected = np.r_[pool, extra+n]
        if siblings:
            return siblings.shuffle(rng, selected)
        if count:
            children = rng.choice(available, count, replace=False)
            selected = np.r_[selected, children+base]
        return rng.permutation(selected)

    optimal_weight = None if optimal is None else optimal.float() * cfg["optimalWeight"]
    frames = torch.cat(parts) if len(parts) > 1 else packed
    return TrainingSet(frames, values, policies, wv, wp, optimal_weight, order, size + count,
                       base if siblings else None)
