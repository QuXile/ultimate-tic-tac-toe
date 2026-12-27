import json
from time import perf_counter

import numpy as np
import torch
from scipy.optimize import minimize, minimize_scalar
from scipy.special import logsumexp, softmax

from data import Dataset, predict
from networks import adjust_draw, calibrated, load
from targets import solved
from workspace import folder, manifest, read, write


def loss(p, y):
    return -np.log(p[np.arange(len(y)), y].clip(1e-6))


def calibrate(logits, y):
    result = minimize_scalar(lambda t: loss(softmax(logits / t, axis=1), y).mean(),
                             bounds=(.35, 4), method="bounded")
    return result.x


def scores(p, y):
    onehot = np.eye(3)[y]
    gaps = []
    for c in range(3):
        bins = np.array_split(p[:, c].argsort(), 10)
        gaps.append(sum(abs((p[group, c] - onehot[group, c]).sum()) for group in bins) / len(y))
    return dict(n=len(y), nll=loss(p, y).mean(), brier=((p - onehot)**2).sum(1).mean(),
                accuracy=(p.argmax(1) == y).mean(), ece=gaps,
                forecast=p.mean(0).tolist(), actual=onehot.mean(0).tolist())


def interval(delta, keys):
    # 共享开局或复弈起点的对局一起抽取。
    _, ids = np.unique(keys, return_inverse=True)
    total = np.bincount(ids, weights=delta)
    count = np.bincount(ids)
    if len(count) < 2:
        return dict(families=len(count), delta=delta.mean(), ci95=None)
    rng = np.random.default_rng(12605)
    means = np.empty(5000)
    for batch in np.split(means, 50):
        draws = rng.integers(len(count), size=(len(batch), len(count)))
        batch[:] = total[draws].sum(1) / count[draws].sum(1)
    return dict(families=len(count), delta=delta.mean(), ci95=np.quantile(means, [.025, .975]).tolist())


def policy_results(logits, legal, moves):
    selected = np.arange(len(moves)), moves
    if not legal[selected].all():
        raise ValueError('评测实着不合法')
    z = np.where(legal, logits, -np.inf)
    # 分数相同按宫、格依次取用，与逐着最优率的 argmax 一致。
    hits = np.argsort(-z, axis=1, kind="stable")[:, :3] == moves[:, None]
    return dict(top1=hits[:, 0], top3=hits.any(1), nll=logsumexp(z, axis=1) - z[selected])


def policy_scores(results, counts, mask):
    n = counts[mask]
    return dict(n=len(n), legal=n.mean(), random1=(1/n).mean(), random3=np.minimum(3/n, 1).mean(),
                uniform=np.log(n).mean(), **{k: values[mask].mean() for k, values in results.items()})


def value_results(probs, y):
    return dict(nll=loss(probs, y), brier=((probs - np.eye(3)[y])**2).sum(1), accuracy=probs.argmax(1) == y,
                draw_gap=probs[:, 1] - (y == 1), draw_brier=(probs[:, 1] - (y == 1))**2)


def strata(ply):
    return dict(early=ply <= 18, middle=(ply > 18) & (ply < 43), late=ply >= 43,
                first=ply % 2 == 0, second=ply % 2 == 1)


def paired(current, baseline, families, mask):
    return {k: interval(v[mask].astype(float) - baseline[k][mask], families[mask]) for k, v in current.items()}


def calibrations(v, p, legal, y, moves):
    z = np.where(legal, p, -np.inf)
    actual = p[np.arange(len(moves)), moves]
    assert legal[np.arange(len(moves)), moves].all()
    def nll(t):
        return (logsumexp(z/t, axis=1) - actual/t).mean()
    return calibrate(v, y), minimize_scalar(nll, bounds=(.35, 4), method="bounded").x


def draw_calibration(logits, outcome):
    # 胜负差与和棋相对于胜负中点的距离，分别在独立校准分区上拟合。
    win = (logits[:, 0]-logits[:, 2]) / 2
    draw = logits[:, 1]-(logits[:, 0]+logits[:, 2]) / 2

    def objective(params):
        a, b, offset = params
        z = np.stack((a*win, b*draw+offset, -a*win), 1)
        return (logsumexp(z, axis=1) - z[np.arange(len(z)), outcome]).mean()

    fit = minimize(objective, [1., 1., 0.], method="L-BFGS-B", bounds=[(.25, 3), (.25, 3), (-1, 1)])
    if not fit.success:
        raise ValueError(fit.message)
    a, b, c = fit.x
    return 1/a, dict(scale=b/a, bias=c/a)


def fit(data, net, mode):
    if mode == "none":
        return {"temperature": {"value": 1., "policy": 1.}}
    if mode not in ("draw", "temperature"):
        raise ValueError("校准方式应为 temperature、draw 或 none")
    frames, labels = data.packed("cal"), data.labels("cal")
    v, p = predict(net, data, frames)
    v = v.cpu().double().numpy()
    if p is None:
        t, pt = calibrate(v, labels), 1.
    else:
        mask = (frames[:, :81].cpu().numpy() & 4) != 0
        t, pt = calibrations(v, p.cpu().double().numpy(), mask, labels, data.moves("cal"))
    metrics = {}
    if mode == "draw":
        t, metrics["draw"] = draw_calibration(v, labels)
        adjust_draw(net, metrics["draw"])
    return dict(metrics, temperature=dict(value=t, policy=pt))


def calibrated_run(key, cfg, data):
    role = cfg.get("role", "best")
    asset = manifest(key)
    if asset["task"] == "export":
        net, temp = calibrated(key, role, data.device)
        model = asset["config"]
        ref = manifest(model["checkpoint"])["checkpoints"][model["role"]]
        return net, dict(epoch=ref["epoch"], sha256=ref["sha256"], temperature=temp, calibratedBy=key)
    net, ref = load(key, role, data.device)
    return net, dict(epoch=ref["epoch"], sha256=ref["sha256"], **fit(data, net, cfg["calibration"]))


def examples(data, cfg):
    if cfg.get("holdout"):
        path = folder(cfg["holdout"])
        source, = [k for k in manifest(cfg["holdout"])["parents"] if "/games/" in k]
        rows = read(path / "test.json")
        with (folder(source) / "games.jsonl").open(encoding="utf-8") as f:
            games = {r["index"]: r for r in map(json.loads, f)}
        packed = np.fromfile(path / "test.bin", np.uint8).reshape(len(rows), 200)
        moves, teachers = [], []
        for r in rows:
            game, i = games[r["index"]], r["ply"]
            if game["type"] != "test" or game["moves"][:i] != r["moves"] or i < game["start"]:
                raise ValueError("留出棋谱与局面不一致")
            moves.append(game["moves"][i])
            teachers.append(int(game["engines"][i-game["start"]]))
        y, group, ply = (np.array([r[k] for r in rows]) for k in ("y", "family", "ply"))
        return (torch.as_tensor(packed, device=data.device), y, np.asarray(moves), group, ply,
                dict(mcts=np.asarray(teachers) == 1, minimax=np.asarray(teachers) == 0))
    split = cfg["split"]
    if split not in ("test", "val"):
        raise ValueError("评测分区应为 val 或 test")
    table = data.table(split)
    mask = table[:, 6].astype(bool)
    frames = data.packed(split)[torch.as_tensor(mask, device=data.device)]
    return frames, data.labels(split)[mask], data.moves(split)[mask], table[mask, 7], table[mask, 4], {}


def forecast(net, temp, data, frames):
    v, p = predict(net, data, frames)
    probs = softmax(v.cpu().double().numpy() / temp["value"], axis=1)
    return probs, None if p is None else p.cpu().double().numpy() / temp["policy"]


def exact_score(path, split, net, temp, data):
    _, frames, values, policy, useful = solved(path, data, split)
    probs, logits = forecast(net, temp, data, frames)
    outcome = values.argmax(1).cpu().numpy()
    metrics = scores(probs, outcome)
    if logits is not None and useful.any():
        ids = np.where(useful.cpu().numpy())[0]
        optimal = policy.cpu().numpy()[ids, logits[ids].argmax(1)] > 0
        metrics.update(decisions=len(ids), optimal=optimal.mean())
        for result, name in enumerate(("win", "draw")):
            chosen = optimal[outcome[ids] == result]
            metrics[name] = dict(decisions=len(chosen), missed=int((~chosen).sum()))
    return metrics


def evaluate(cfg, data, net, temp):
    frames, y, moves, families, ply, groups = examples(data, cfg)
    legal = (frames[:, :81].cpu().numpy() & 4) != 0
    counts = legal.sum(1)
    choice = counts > 1
    probs, logits = forecast(net, temp, data, frames)
    policy = policy_results(logits, legal, moves) if logits is not None else None
    groups.update(strata(ply), free=legal.reshape(-1, 9, 9).any(2).sum(1) > 1)

    def report(mask):
        result = dict(value=scores(probs[mask], y[mask]))
        if policy and (choice & mask).any():
            result["policy"] = policy_scores(policy, counts, choice & mask)
        return result

    metrics = report(np.ones(len(y), bool))
    metrics["groups"] = {k: report(mask) for k, mask in groups.items() if mask.any()}
    metrics["paired"] = {}
    for key in cfg.get("compare", []):
        base, params = calibrated_run(key, {**cfg, "role": "best"}, data)
        q, l = forecast(base, params["temperature"], data, frames)
        item = dict(value=paired(value_results(probs, y), value_results(q, y), families, np.ones(len(y), bool)))
        if policy and l is not None and choice.any():
            item["policy"] = paired(policy, policy_results(l, legal, moves), families, choice)
        metrics["paired"][key] = item
    metrics["exact"] = {key:exact_score(folder(key), cfg["split"], net, temp, data)
                        for key in cfg.get("solved", [])}
    return metrics


@torch.no_grad()
def benchmark(data, net, batches):
    out = {}
    frames = data.packed("val")
    for size in batches:
        indices = torch.arange(size, device=data.device) % len(frames)
        args = (data.nodes("val", indices), data.edges)
        if hasattr(net, "policy"):
            args += data.cells,
        for _ in range(8):
            net(*args)
        times = []
        for _ in range(7):
            if data.device == "cuda":
                torch.cuda.synchronize()
            start = perf_counter()
            for _ in range(20):
                net(*args)
            if data.device == "cuda":
                torch.cuda.synchronize()
            times.append((perf_counter()-start)/20)
        dt = np.median(times)
        out[str(size)] = dict(batchMs=dt*1000, positionsPerSecond=size/dt)
    return out


def measure(job):
    path, cfg = folder(job["id"]), job["config"]
    device = cfg["device"]
    torch.set_num_threads(3)
    data = Dataset(folder(cfg["dataset"]), device)
    key = cfg["model"]
    if job["task"] == "benchmark":
        net, ref = load(key, cfg["role"], device)
        return dict(epoch=ref["epoch"], sha256=ref["sha256"],
                    device=torch.cuda.get_device_name() if device == "cuda" else "cpu",
                    batches=benchmark(data, net, cfg["sizes"]))
    net, details = calibrated_run(key, cfg, data)
    if job["task"] == "export":
        from export import export
        return export(job, data, net, details)
    metrics = evaluate(cfg, data, net, details["temperature"])
    write(path / "metrics.json", dict(details, **metrics))
    return {k:v for k, v in metrics.items() if k not in ("groups", "paired")}
