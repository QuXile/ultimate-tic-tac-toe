import torch

from workspace import RULES, folder, manifest, read, sha

from .cross_lines import CrossNet
from .graph import DualNet, ValueNet
from .local_lines import LocalNet
from .standard import StandardNet


def create(rule, spec):
    if rule not in RULES:
        raise ValueError(f"{rule} 尚未接入网络")
    arch, heads = spec["arch"], spec["heads"]
    args = spec["width"], spec["depth"]
    if spec["encoding"] != "graph-v1" or heads not in ("value", "dual"):
        raise ValueError(f"不支持的输入输出 {spec}")
    if arch == "graph-v1":
        return (DualNet if heads == "dual" else ValueNet)(*args)
    if arch == "local-routes-v1" and rule == "local-lines" and heads == "dual":
        return LocalNet(*args)
    if arch == "cross-routes-v1" and rule == "cross-lines" and heads == "dual":
        return CrossNet(*args)
    if arch == "standard-routes-v1" and rule == "standard" and heads == "dual":
        return StandardNet(*args)
    raise ValueError(f"{rule} 不支持 {arch} 的 {heads} 网络")


def checkpoint(key, role="best"):
    asset = manifest(key)
    if asset["task"] == "export":
        role = asset["config"]["role"]
        key = asset["config"]["checkpoint"]
        asset = manifest(key)
    if asset["task"] != "train":
        raise ValueError(f"{key} 不是训练实验")
    ref = asset["checkpoints"][role]
    path = folder(key) / ref["file"]
    if sha(path) != ref["sha256"]:
        raise ValueError(f"{key} 的权重已改变")
    return asset, path, ref


def load(key, role="best", device="cpu"):
    asset, path, ref = checkpoint(key, role)
    net = create(key.split("/")[0], asset["network"])
    state = torch.load(path, weights_only=True, map_location="cpu")
    if state["epoch"] != ref["epoch"]:
        raise ValueError("检查点轮次不一致")
    net.load_state_dict(state["model"])
    return net.to(device).eval(), ref


def calibrated(key, role, device):
    net, ref = load(key, role, device)
    asset = manifest(key)
    path = folder(key)
    report = {}
    if asset["task"] == "export":
        role = asset["config"]["role"]
        if asset["config"]["weights"] != ref["sha256"]:
            raise ValueError("模型与入选检查点不一致")
    if vector := asset["config"].get("calibrationVector"):
        shift, draw, *scales = vector
        with torch.no_grad():
            layer = net.readout[-1]
            mult = layer.bias.new_tensor(scales)
            layer.weight.copy_((layer.weight-layer.weight.mean(0))*mult[:, None])
            layer.bias.copy_((layer.bias-layer.bias.mean())*mult + layer.bias.new_tensor([shift,draw,-shift]))
        return net, {"value":1.}
    if asset["task"] == "export" and not (path / "metrics.json").exists():
        path = folder(asset["config"]["checkpoint"])
    candidates = ["metrics.json", "validation.json"] if role == "best" or (path / "metrics.json").exists() and asset["task"] == "export" else ["validation-last.json"]
    for name in candidates:
        if (path / name).exists():
            report = read(path / name)
            if report.get("epoch") == ref["epoch"] and report.get("sha256", ref["sha256"]) == ref["sha256"]:
                break
    else:
        report = {}
    if "draw" in report:
        adjust_draw(net, report["draw"])
    t = report.get("temperature", {"value": 1., "policy": 1.})
    return net, t if isinstance(t, dict) else {"value": t}


@torch.no_grad()
def adjust_draw(net, adjustment):
    # 和棋修正直接并入输出层，使导出、批量对弈和网页使用同一份计算图。
    head = net.readout[-1]
    for param in (head.weight, head.bias):
        mid = (param[0]+param[2]) / 2
        param[1].sub_(mid).mul_(adjustment["scale"]).add_(mid)
    head.bias[1].add_(adjustment["bias"])
