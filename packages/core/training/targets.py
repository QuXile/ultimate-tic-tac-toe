import numpy as np
import torch

from data import predict
from networks import calibrated
from workspace import folder, read


def solved(path, data, split="train"):
    if read(path / "config.json")["split"] != split:
        raise ValueError(f"求解标签不属于 {split} 分区")
    with np.load(path / "positions.npz") as source:
        if data.digest != str(source["digest"]):
            raise ValueError("求解结果与局面不匹配")
        frames = torch.as_tensor(source["frames"], device=data.device)
        ids = torch.as_tensor(source["ids"], device=data.device)
        q = torch.as_tensor(source["labels"], device=data.device)
    best = q.masked_fill(q == 0, 4).amin(1)
    values = torch.nn.functional.one_hot(best.long()-1, 3).float()
    legal = (frames[:, :81] & 4) != 0
    if q.shape[1] == 9:
        if data.rule != "local-lines" or (legal.reshape(-1, 9, 9).any(2).sum(1) > 1).any():
            raise ValueError("九格答案只适用于唯一目标宫")
        q = q.repeat(1, 9) * legal
    if not torch.equal(q > 0, legal):
        raise ValueError("穷举未覆盖所有合法着")
    policy = best[:, None] == q
    policy = policy / policy.sum(1, keepdim=True)
    return ids, frames, values, policy, q.amax(1) > best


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


def without_proven(data, ids, frames):
    # 教师棋谱是原始朝向，自弈局面是规范朝向。重复时保留逐着已证明的教师局面。
    boards = data.packed("train")[ids, :90].cpu().numpy()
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


def training_set(data, cfg):
    values, weights = data.training_targets()
    weights = weights.pow(cfg["weight"])
    weights /= weights.mean()
    wv, wp = weights * cfg["valueWeight"], weights
    n = len(values)
    proved_rows = torch.zeros(n, device=data.device, dtype=torch.bool)
    policies = None
    if cfg["heads"] == "dual":
        path = folder(cfg["played"])
        meta = read(path / "labels.json")
        if meta["digest"] != data.digest or meta["n"] != n:
            raise ValueError("实着标签与棋谱不匹配")
        counts = np.fromfile(path / "policy.u32", np.uint32).reshape(n, 81)
        policies = torch.as_tensor(counts.astype(np.float32), device=data.device)
        policies /= policies.sum(1, keepdim=True)
        del counts
    for i, key in enumerate(cfg.get("teachers", [])):
        net, t = calibrated(key, "best", data.device)
        alpha = cfg["distill"] / len(cfg["teachers"])
        if not i:
            values.mul_(1-cfg["distill"])
            if policies is not None:
                policies.mul_(1-cfg["distill"])
        for start in range(0, n, 512):
            at = slice(start, start+512)
            v, p = predict(net, data, data.packed("train")[at])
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
            if "packed" in rows and not torch.equal(data.packed("train")[ids], torch.as_tensor(rows["packed"],device=data.device)):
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
    for key in cfg.get("solved", []):
        path = folder(key)
        ids, frames, v, p, critical = solved(path, data)
        can_hold = critical & (v[:, 1] > 0)
        if read(path / "config.json").get("extra", 0):
            if cfg.get("mix") or len(values) > n:
                raise ValueError("扩展分支与自弈分开训练")
            size += min(len(frames), cfg.get("branches", len(frames)))
            data.frames["train"] = torch.cat((data.packed("train"), frames))
            values = torch.cat((values, v))
            policies = torch.cat((policies, p))
            save_draw = torch.cat((save_draw, can_hold))
            wp = torch.cat((wp, critical.float()))
            wv = torch.cat((wv, torch.full_like(critical, cfg["valueWeight"], dtype=torch.float)))
        else:
            if not torch.equal(frames, data.packed("train")[ids]):
                raise ValueError("求解局面错位")
            proved_rows[ids] = True
            save_draw[ids] = can_hold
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
            keep = without_proven(data, overlap[proven], frames)
            frames, v, p, counts = (t[keep] for t in (frames, v, p, counts))
        pool = np.setdiff1d(pool, overlap[~proven])
        size = len(pool) + len(frames)
        data.frames["train"] = torch.cat((data.packed("train"), frames))
        values = torch.cat((values, v))
        policies = torch.cat((policies, p))
        w = counts.float().sqrt().clamp(max=4)
        if len(w):
            w /= w.mean(0).clamp_min(1e-8)
        wp = torch.cat((wp, w[:, 1] * cfg.get("mixPolicy", 1)))
        wv = torch.cat((wv, w[:, 0] * cfg.get("mixValue", .55)))

    def order(epoch):
        rng = np.random.default_rng([cfg["seed"], epoch])
        if size == n and len(pool) == n:
            return rng.permutation(n)
        extra = rng.choice(len(values)-n, size-len(pool), replace=False)
        return rng.permutation(np.r_[pool, extra+n])

    return values, policies, wv, wp, order, size
