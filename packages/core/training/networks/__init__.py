import torch

from graph_spec import check_network
from workspace import calibration_report, checkpoint_ref, folder, manifest, sha

from .cross_lines import CrossNet
from .graph import DualNet, ValueNet
from .line_lead import LeadNet
from .local_lines import LocalNet
from .standard import StandardNet


def create(rule, spec):
    check_network(rule, spec)
    networks = {"graph-v1": DualNet if spec["heads"] == "dual" else ValueNet,
                "local-routes-v1": LocalNet, "cross-routes-v1": CrossNet,
                "standard-routes-v1": StandardNet, "lead-routes-v1": LeadNet}
    return networks[spec["arch"]](spec["width"], spec["depth"])


def checkpoint(key, role="best"):
    asset, _, ref = checkpoint_ref(manifest(key), role)
    path = folder(asset["id"]) / ref["file"]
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
    if vector := asset["config"].get("calibrationVector"):
        shift, draw, *scales = vector
        with torch.no_grad():
            layer = net.readout[-1]
            mult = layer.bias.new_tensor(scales)
            layer.weight.copy_((layer.weight-layer.weight.mean(0))*mult[:, None])
            layer.bias.copy_((layer.bias-layer.bias.mean())*mult + layer.bias.new_tensor([shift,draw,-shift]))
        return net, {"value":1.}
    _, report = calibration_report(asset, role, ref)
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
