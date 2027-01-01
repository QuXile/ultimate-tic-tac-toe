"""Input/output contract shared by planning, training and the web runtime."""
import json
from pathlib import Path

GRAPH = json.loads(Path(__file__).with_name("graph.json").read_text(encoding="utf-8"))


def check_network(rule, spec):
    arch, heads = spec["arch"], spec["heads"]
    network = GRAPH["architectures"].get(arch) if isinstance(arch, str) else None
    if spec.get("encoding", GRAPH["encoding"]) != GRAPH["encoding"] or not network:
        raise ValueError(f"不支持的图编码或网络结构 {arch}")
    if rule not in network["rules"] or heads not in network["heads"]:
        raise ValueError(f"{rule} 不支持 {arch} 的 {heads} 网络")
    for field in ("width", "depth"):
        if type(spec.get(field)) is not int or spec[field] < 1:
            raise ValueError(f"{field} 需要正整数")
    groups = network.get("messageHeads", 1)
    if spec["width"] % groups:
        raise ValueError(f"{arch} 的 width 需要是消息分组数 {groups} 的整数倍")
    return GRAPH["heads"][heads]
