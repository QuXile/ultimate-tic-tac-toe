import math
from time import perf_counter

import numpy as np
import torch
from torch.nn.functional import cross_entropy
from torch.optim.swa_utils import AveragedModel, get_ema_multi_avg_fn

from data import Dataset, allowed, predict
from networks import checkpoint, create
from targets import policy_loss, sibling_loss, training_set
from workspace import atomic_file, folder, sha, write


def batched(compute, labels, batch, capture):
    if not capture or len(labels) < batch:
        return compute

    fixed = torch.arange(batch, device=labels.device)
    stream = torch.cuda.Stream()
    stream.wait_stream(torch.cuda.current_stream())
    with torch.cuda.stream(stream):
        for _ in range(3):
            compute(fixed)
        graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(graph, stream=stream):
            loss = compute(fixed)
    torch.cuda.current_stream().wait_stream(stream)

    def replay(ids):
        if len(ids) != batch:
            # 尾批按实际大小计算，原地清零以保留下轮重放绑定的梯度地址。
            return compute(ids, release=False)
        fixed.copy_(ids)
        graph.replay()
        return loss

    return replay


def validation(data, factor):
    frames = data.packed("val")
    labels = torch.as_tensor(data.labels("val"), device=data.device)
    choices = ((frames[:, :81] & 4) != 0).sum(1) > 1
    moves = torch.as_tensor(data.moves("val"), device=data.device)

    def measure(net):
        v, p = predict(net, data, frames)
        value = cross_entropy(v, labels).item()
        row = dict(value=value, accuracy=(v.argmax(1) == labels).float().mean().item(), score=value)
        if p is not None:
            policy = cross_entropy(p[choices], moves[choices]).item()
            match = p[choices].argsort(dim=1, descending=True, stable=True)[:, :3] == moves[choices, None]
            row.update(policy=policy, top1=match[:, 0].float().mean().item(), top3=match.any(1).float().mean().item(),
                       score=factor*value+policy)
        return row

    return measure


def record(job, state):
    path = folder(job["id"])
    epoch = state["epoch"]
    rel = f"checkpoints/epoch-{epoch:03d}.pt"
    file = path / rel
    with atomic_file(file) as f:
        torch.save(state, f)
    ref = dict(file=rel, sha256=sha(file), epoch=epoch, resumable=True)
    records = job.setdefault("checkpoints", {})
    previous = {r["file"] for r in records.values()}
    records["last"] = ref
    if state["best"] == epoch:
        records["best"] = ref
    write(path / "manifest.json", job)
    write(path / "history.json", dict(history=state["history"], best=state["best"]))
    for obsolete in previous - {r["file"] for r in records.values()}:
        (path / obsolete).unlink(missing_ok=True)


def train(job):
    started = perf_counter()
    path, cfg = folder(job["id"]), job["config"]
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()
    torch.set_num_threads(3)
    torch.manual_seed(cfg["seed"])
    data = Dataset(folder(cfg["dataset"]), device)
    spec = job["network"]
    dual = spec["heads"] == "dual"
    net = create(data.rule, spec)
    if cfg.get("parent"):
        owner, base, ref = checkpoint(cfg["parent"], cfg.get("role", "best"))
        weights = torch.load(base, weights_only=True, map_location="cpu")["model"]
        parent = owner["network"]
        if {k:v for k,v in spec.items() if k != "heads"} != {k:v for k,v in parent.items() if k != "heads"}:
            raise ValueError("父权重的架构、尺寸或特征不同")
        if parent["heads"] != spec["heads"]:
            weights = {k:v for k,v in weights.items() if not k.startswith("policy.")}
            missing, extra = net.load_state_dict(weights, strict=False)
            if extra or any(not name.startswith("policy.") for name in missing):
                raise ValueError("迁移主干失败")
        else:
            net.load_state_dict(weights)
        job["initializedFrom"] = ref["sha256"]
    net.to(device)
    params = sum(p.numel() for p in net.parameters())
    job["runtime"] = dict(device=torch.cuda.get_device_name() if device == "cuda" else "cpu",
                          torch=str(torch.__version__), cuda=torch.version.cuda, parameters=params)
    batch, epochs = cfg["batch"], cfg["epochs"]
    targets = training_set(data, cfg)
    size = targets.size
    measure = validation(data, cfg.get("selectionValue", 2))
    steps = math.ceil(size / batch)
    groups = [dict(params=[p for name, p in net.named_parameters() if not name.startswith("policy.")])]
    if dual:
        groups.insert(0, dict(params=net.policy.parameters()))
    opt = torch.optim.AdamW(groups, weight_decay=1e-4, fused=device == "cuda")
    schedule = torch.optim.lr_scheduler.OneCycleLR(opt, cfg["rates"], pct_start=.1 if epochs*steps != 10 else .2,
                                                   cycle_momentum=False, total_steps=epochs*steps)
    # 验证、导出和迁移统一使用 model。恢复优化器时另取同一时刻的原始参数。
    decay = cfg.get("emaDecay", 0)
    ema = AveragedModel(net, multi_avg_fn=get_ema_multi_avg_fn(decay)) if decay else None
    selected = ema.module if ema else net
    history, best = [], 0
    if job.get("checkpoints"):
        ref = job["checkpoints"]["last"]
        file = path / ref["file"]
        if sha(file) != ref["sha256"]:
            raise ValueError("恢复文件已损坏")
        state = torch.load(file, map_location="cpu", weights_only=True)
        if state["config"] != cfg or state["digest"] != data.digest:
            raise ValueError("训练数据或参数已改变")
        selected.load_state_dict(state["model"])
        if ema:
            net.load_state_dict(state["trainModel"])
            ema.n_averaged.fill_(state["averaged"])
        opt.load_state_dict(state["optimizer"])
        schedule.load_state_dict(state["schedule"])
        history, best = state["history"], state["best"]
        # 清单与历史分别原子写入。两次写入之间中断，以已核对的检查点补全历史。
        write(path / "history.json", dict(history=history, best=best))
        torch.set_rng_state(state["rng"])
        if device == "cuda":
            torch.cuda.set_rng_state(state["gpuRng"])

    def remaining():
        if cfg.get("patience") and len(history) - best >= cfg["patience"]:
            return 0
        return epochs - len(history)

    def compute(ids, release=True):
        net.zero_grad(set_to_none=release)
        nodes = data.unpack(targets.frames.index_select(0, ids), net)
        with torch.autocast(device, dtype=torch.bfloat16, enabled=device == "cuda" and cfg.get("amp", True)):
            if dual:
                wdl, policy = net(nodes, data.edges, data.cells)
            else:
                wdl = net(nodes, data.edges)
        logits = wdl.float()
        loss = cross_entropy(logits, targets.values[ids], reduction="none") * targets.value_weight[ids]
        if dual:
            bonus = targets.optimal_weight[ids] if targets.optimal_weight is not None else None
            loss = loss + policy_loss(allowed(policy, nodes), targets.policy(ids), bonus) * targets.policy_weight[ids]
        if targets.sibling_start is not None and cfg["siblingWeight"]:
            pairs = sibling_loss(logits, ids, targets.sibling_start)
            loss = loss.sum() + cfg["siblingWeight"] * pairs
            (loss / len(ids)).backward()
        else:
            loss.mean().backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.)
        return loss.detach().sum()

    print(spec, job["runtime"], "每轮", size, "个局面")
    (path / "checkpoints").mkdir(exist_ok=True)
    net.train()
    capture = device == "cuda" and cfg.get("capture", True) and remaining() > 0
    backward = batched(compute, targets.values, batch, capture)
    if device == "cuda":
        torch.cuda.synchronize()
    timing = dict(prepare=perf_counter() - started, training=0., validation=0., checkpoint=0.)
    while remaining() > 0:
        epoch = len(history) + 1
        if (path / "pause").exists():
            raise InterruptedError
        start = perf_counter()
        total = torch.zeros((), device=device)
        net.train()
        for ids in torch.as_tensor(targets.order(epoch), device=device).split(batch):
            total += backward(ids)
            opt.step()
            if ema:
                ema.update_parameters(net)
            schedule.step()
        loss = total.item() / size
        seconds = perf_counter()-start
        timing["training"] += seconds
        validating = perf_counter()
        row = dict(epoch=epoch, loss=loss, seconds=seconds, **measure(selected))
        if ema:
            row["unaveraged"] = measure(net)
        timing["validation"] += perf_counter() - validating
        if not math.isfinite(row["score"]+loss):
            raise ValueError("非有限损失")
        history.append(row)
        best = min(history, key=lambda r: r["score"])["epoch"]
        state = dict(model=selected.state_dict(), config=cfg, epoch=epoch, history=history, digest=data.digest,
                     optimizer=opt.state_dict(), schedule=schedule.state_dict(), best=best,
                     rng=torch.get_rng_state(), gpuRng=torch.cuda.get_rng_state() if device == "cuda" else None)
        if ema:
            state.update(trainModel=net.state_dict(), averaged=ema.n_averaged.item())
        saving = perf_counter()
        record(job, state)
        timing["checkpoint"] += perf_counter() - saving
        write(path / "progress.json", dict(epoch=epoch, epochs=epochs, seconds=seconds, best=best,
                                           remainingSeconds=remaining()*(perf_counter()-start), timing=timing))
        print(f"{epoch:2d}/{epochs} | 价值 {row['value']:.5f}  首选 {row.get('top1',0):.2%}  综合 {row['score']:.5f}"
              f"  {seconds:.1f}s  {size/seconds:.0f} 局面/秒  最佳 {best}", flush=True)
    timing["total"] = perf_counter() - started
    if device == "cuda":
        job["runtime"].update(peakAllocatedMiB=torch.cuda.max_memory_allocated()/2**20,
                              peakReservedMiB=torch.cuda.max_memory_reserved()/2**20)
    return dict(best=history[best-1], epochs=len(history), sessionSeconds=timing,
                samplesPerEpoch=size, trainingSeconds=sum(r["seconds"] for r in history))
