import json
from time import perf_counter

import numpy as np
import torch
from scipy.optimize import minimize, minimize_scalar
from scipy.special import logsumexp, softmax

from data import Dataset, predict
from networks import adjust_draw, calibrated, load
from targets import solved
from workspace import PROJECT, ROOT, folder, manifest, read, write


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


def exact_choices(logits, optimal, outcome, legal, *, policy=True):
    # 候选按编号稳定打破同分。第二名仍可能是同结果的最优着，单独记录能否挽回首选错误。
    z = np.where(legal, logits, -np.inf)
    pair = np.argsort(-z, axis=1, kind="stable")[:, :2]
    selected = np.take_along_axis(optimal, pair, axis=1)
    missed = ~selected[:, 0]
    result = dict(decisions=len(z), optimal=float((~missed).mean()), recoveredBySecond=int(selected[missed, 1].sum()))
    if policy:
        result["optimalMass"] = float((softmax(z, axis=1) * optimal).sum(1).mean())
    free = legal.reshape(-1, 9, 9).any(2).sum(1) > 1
    for name, mask in (("win", outcome == 0), ("draw", outcome == 1), ("free", free),
                       ("forcedBoard", ~free), ("unique", optimal.sum(1) == 1)):
        result[name] = dict(decisions=int(mask.sum()), missed=int(missed[mask].sum()))
    return result


def child_scores(ends, probabilities, labels):
    # 模型以应手方为视角，原落子方得分是应手方的负率加一半和率。
    terminal = ends > 0
    strength = np.full(ends.shape, -np.inf)
    strength[terminal] = (3 - labels[terminal]) / 2
    strength[ends == 0] = probabilities[:, 2] + .5 * probabilities[:, 1]
    return strength


def decision_loss(strength, labels):
    legal = labels != 0
    best = np.where(legal, labels, 4).min(1)
    chosen = np.where(legal, strength, -np.inf).argmax(1)
    return (labels[np.arange(len(best)), chosen].astype(float) - best) * 50


def paired_decisions(current, baseline, families):
    # 同一局里的多手、同一起点的多局共用抽样单位。两边都错时，错失胜局与直接输掉也有区别。
    fixed, lost = (current == 0) & (baseline > 0), (current > 0) & (baseline == 0)
    return dict(corrected=int(fixed.sum()), regressed=int(lost.sum()),
                optimal=interval(fixed.astype(float) - lost, families),
                regret=interval(current - baseline, families))


def after_moves(ends, plies, probabilities, labels):
    # 引擎返回 1 先手胜、2 后手胜、3 和棋。标签按原落子方的胜、和、负依次为 1、2、3。
    from successors import proven_children
    child_outcomes = proven_children(labels, ends, plies)
    legal = labels != 0
    strength = child_scores(ends, probabilities, labels)
    best = np.where(legal, labels, 4).min(1)
    metrics = exact_choices(strength, labels == best[:, None], best-1, legal, policy=False)
    losses = decision_loss(strength, labels)
    metrics.update(terminal=int((ends > 0).sum()), regret=float(losses.mean()))
    if len(child_outcomes):
        metrics["value"] = scores(probabilities[:, ::-1], 2 - child_outcomes)
    return metrics


def exact_score(path, split, net, temp, data, children, references):
    indices, frames, values, policy, useful, labels = solved(path, data, split)
    probs, logits = forecast(net, temp, data, frames)
    outcome = values.argmax(1).cpu().numpy()
    metrics = scores(probs, outcome)
    comparisons = {}
    if useful.any():
        ids = np.flatnonzero(useful.cpu().numpy())
        if logits is not None:
            legal = (frames[:, :81].cpu().numpy()[ids] & 4) != 0
            metrics.update(exact_choices(logits[ids], policy.cpu().numpy()[ids] > 0, outcome[ids], legal))
        if children:
            from native_bridge import candidate_frames
            positions = indices[useful].cpu().numpy()
            parents = frames[useful]
            answers = labels[useful].cpu().numpy()
            ends, plies, packed = candidate_frames(data, split, positions, parents.cpu().numpy())
            batch = torch.as_tensor(packed, device=data.device)

            def predict_after(model, temperature):
                return forecast(model, temperature, data, batch)[0] if len(packed) else np.empty((0, 3))

            predicted = predict_after(net, temp)
            metrics["children"] = after_moves(ends, plies, predicted, answers)
            if references:
                families = data.table(split)[positions, 7]
                errors = decision_loss(child_scores(ends, predicted, answers), answers)
                policy_errors = decision_loss(logits[ids], answers) if logits is not None else None
                for key, (base, temperature) in references.items():
                    other = child_scores(ends, predict_after(base, temperature), answers)
                    pair = dict(children=paired_decisions(errors, decision_loss(other, answers), families))
                    if policy_errors is not None:
                        _, prior = forecast(base, temperature, data, parents)
                        if prior is not None:
                            pair["policy"] = paired_decisions(policy_errors, decision_loss(prior, answers), families)
                    comparisons[key] = pair
    return metrics, comparisons


def web_order(rows, labels):
    # 排序直接来自网页中的 AI 列，保留其复核和同分规则。严格核对每行整个合法集合。
    if len(rows) != len(labels):
        raise ValueError("分析局面数不匹配")
    ranks = np.full(labels.shape, -np.inf)
    for i, row in enumerate(rows):
        if sorted(row) != np.flatnonzero(labels[i]).tolist():
            raise ValueError("网页候选与求解合法着不一致")
        ranks[i, row] = -np.arange(len(row))
    return ranks


def merged_cases(cases):
    ids, labels = (np.concatenate(parts) for parts in zip(*cases.values(), strict=True))
    indices, first, inverse = np.unique(ids, return_index=True, return_inverse=True)
    if not np.array_equal(labels[first][inverse], labels):
        raise ValueError("同一留出局面的求解标签冲突")
    return indices, labels[first]


def web_comparisons(job, data, metrics, node):
    cfg, path = job["config"], folder(job["id"])
    split = cfg["split"]
    cases = {}
    for key in cfg["solved"]:
        ids, _, _, _, critical, labels = solved(folder(key), data, split)
        if critical.any():
            cases[key] = ids[critical].cpu().numpy(), labels[critical].cpu().numpy()
    if not cases:
        raise ValueError("没有能区分胜负和的逐着标签")
    indices, labels = merged_cases(cases)
    write(path / "review-input.json", dict(indices=indices.tolist(), digest=data.digest))
    node(PROJECT / "apps/web/bench/review-picks.mjs", path, ROOT)
    report = read(path / "review-orders.json")
    if report["indices"] != indices.tolist() or report["digest"] != data.digest:
        raise ValueError("网页分析与送测局面不对应")
    # 合计按唯一行号取一次，同一组在多段残局中也要一起重采样。
    subsets = {key: np.searchsorted(indices, ids) for key, (ids, _) in cases.items()}
    subsets[None] = slice(None)
    legal = labels > 0
    best = np.where(legal, labels, 4).min(1)
    families = data.table(split)[indices, 7]
    for n in map(str, cfg["webVisits"]):
        def strength(model):
            return web_order(report["models"][model]["order"][n], labels)

        rank = strength(cfg["model"])
        loss = decision_loss(rank, labels)
        others = {ref: decision_loss(strength(ref), labels) for ref in cfg.get("compare", [])}
        for key, subset in subsets.items():
            group = metrics if key is None else metrics["exact"][key]
            item = exact_choices(rank[subset], labels[subset] == best[subset, None], best[subset]-1,
                                 legal[subset], policy=False)
            group.setdefault("web", {})[n] = dict(item, regret=float(loss[subset].mean()))
            for ref, baseline in others.items():
                pair = metrics["paired"][ref]
                target = pair if key is None else pair["exact"][key]
                target.setdefault("web", {})[n] = paired_decisions(loss[subset], baseline[subset], families[subset])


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
    children = cfg.get("children", False)
    references = {}
    for key in cfg.get("compare", []):
        base, params = calibrated_run(key, {**cfg, "role": "best"}, data)
        q, l = forecast(base, params["temperature"], data, frames)
        item = dict(value=paired(value_results(probs, y), value_results(q, y), families, np.ones(len(y), bool)))
        if policy and l is not None and choice.any():
            item["policy"] = paired(policy, policy_results(l, legal, moves), families, choice)
        metrics["paired"][key] = item
        if children:
            references[key] = (base, params["temperature"])
    metrics["exact"] = {}
    for key in cfg.get("solved", []):
        result, comparisons = exact_score(folder(key), cfg["split"], net, temp, data, children, references)
        metrics["exact"][key] = result
        for other, pair in comparisons.items():
            metrics["paired"][other].setdefault("exact", {})[key] = pair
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


def measure(job, node):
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
    if "webVisits" in cfg:
        web_comparisons(job, data, metrics, node)
    write(path / "metrics.json", dict(details, **metrics))
    return {k:v for k, v in metrics.items() if k not in ("groups", "paired")}
