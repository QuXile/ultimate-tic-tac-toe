import json
import shutil

import numpy as np
import onnx
import onnxruntime as ort
import torch

from weights import layouts
from graph_spec import GRAPH, check_network
from validation import export_identifier
from workspace import PROJECT, check, folder, manifest, read, sha, write


class Web(torch.nn.Module):
    def __init__(self, net, temperature):
        super().__init__()
        self.model = net
        self.temp = temperature

    def forward(self, nodes, edges, cells=None):
        if cells is None:
            return self.model(nodes[None], edges)[0] / self.temp["value"]
        v, p = self.model(nodes[None], edges, cells)
        return v[0] / self.temp["value"], p[0] / self.temp["policy"]


@torch.no_grad()
def parity(file, web, data):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    runtime = ort.InferenceSession(str(file), options, providers=["CPUExecutionProvider"])
    feeds = dict(edges=data.edges.cpu().numpy())
    if hasattr(web.model, "policy"):
        feeds["cells"] = data.cells.cpu().numpy()
    if [v.name for v in runtime.get_inputs()] != ["nodes", *feeds]:
        raise ValueError("导出模型未保留图输入")
    paths = read(data.path / "paths.json")
    maps = read(data.path / "d4.json")
    symmetry = GRAPH["symmetry"]
    if len(maps) != symmetry["transforms"]:
        raise ValueError("对称映射不完整")
    rows = data.table("val")[:symmetry["samples"]]
    originals, rotated = [], []
    errors = []
    for i, x in enumerate(data.nodes("val", np.arange(len(rows))).cpu()):
        result = web(x, *(torch.from_numpy(a) for a in feeds.values()))
        prediction = result if isinstance(result, tuple) else (result,)
        outputs = runtime.run(None, dict(nodes=x.numpy(), **feeds))
        errors.append([abs(a.numpy() - b).max() for a, b in zip(prediction, outputs, strict=True)])
        game, ply = rows[i, 3:5]
        moves = paths[game][:ply]
        m = maps[i % (len(maps) - 1) + 1]
        probs = prediction[0].softmax(0).tolist()
        original = dict(moves=moves, probs=probs)
        rotation = dict(moves=[m[a] for a in moves], probs=probs)
        if len(prediction) == 2:
            original["policy"] = prediction[1].tolist()
            rotation["policy"] = prediction[1][np.argsort(m)].tolist()
        originals.append(original)
        rotated.append(rotation)
    err = np.max(errors, axis=0)
    if not (err < 1e-4).all():
        raise ValueError(f"ONNX 与训练端不一致 {err}")
    write(file.parent.parent / "parity.json", originals + rotated)
    return dict(cases=len(rows), maxError=err.tolist())


def export(job, data, net, details):
    path, cfg = folder(job["id"]), job["config"]
    model = export_identifier(data.rule, path.name, cfg)
    job["network"] = spec = manifest(cfg["model"])["network"]
    dest = path / "export"
    dest.mkdir()
    file = dest / (model + ".onnx")
    web = Web(net.cpu().eval(), details["temperature"])
    inputs = dict(nodes=data.template.cpu(), edges=data.edges.cpu())
    contract = check_network(data.rule, spec)
    axes = {"nodes": {0: "N"}, "edges": {0: "E"}}
    if spec["heads"] == "dual":
        inputs["cells"] = data.cells.cpu()
        axes.update(cells={0: "C"}, policy={0: "C"})
    torch.onnx.export(web, tuple(inputs.values()), file, dynamo=False, opset_version=18,
                      input_names=contract["inputs"], output_names=contract["outputs"], dynamic_axes=axes)
    onnx.checker.check_model(str(file))
    result = parity(file, web, data)
    cfg.update(checkpoint=cfg["model"], weights=details["sha256"], onnx="export/"+file.name)
    preset = GRAPH["rules"][data.rule]["preset"]
    t = details["temperature"]
    info = f'价值温度 {t["value"]:.4f}'
    if spec["heads"] == "dual":
        info += f' · 策略温度 {t["policy"]:.4f}'
    if "draw" in details:
        info += " · 和棋修正"
    entry = dict(id=model, name=cfg.get("label", model), heads=spec["heads"],
                 network={k: v for k, v in spec.items() if k != "heads"},
                 verified=[], experimental=[preset], asset=job["id"], sha256=sha(file),
                 description=cfg.get("description", "实验候选，尚未通过换边实测审核。"),
                 architecture=f'{spec["arch"]} · {spec["depth"]} 层 · {spec["width"]} 维',
                 training=f'{cfg["model"]} 第 {details["epoch"]} 轮', calibration=info,
                 parameters=sum(p.numel() for p in net.parameters()))
    # 候选换边测试使用与随包版本相同的内核。网页导入外部模型仍只读取 ONNX。
    index = layouts(dest, [entry])
    if index:
        write(path / "layout.json", index)
        result["layoutSha256"] = sha(path / "layout.json")
    write(dest / "manifest.json", {"graph": GRAPH["version"], "models": [entry]})
    write(path / "metrics.json", dict(details, **result))
    return dict(result, model=model, sha256=entry["sha256"])


def promote(key):
    asset = check(key)
    if asset["task"] != "export" or asset["status"] != "complete" or "imported" in asset:
        raise ValueError("只能添加已通过导出检查的新模型")
    src = folder(key) / "export"
    dest = PROJECT / "apps/web/models/builtin"
    table = read(dest / "manifest.json")
    entry, = read(src / "manifest.json")["models"]
    if (entry.get("asset") != key or entry.get("sha256") != asset["result"]["sha256"] or
            entry["id"] != export_identifier(key.split("/")[0], folder(key).name, asset["config"])):
        raise ValueError("候选清单与导出记录不符")
    target = dest / (entry["id"] + ".onnx")
    if target.exists() or any(m["id"] == entry["id"] for m in table["models"]):
        raise ValueError("同名模型已存在，请使用新标识")
    table["models"].append(entry)
    layout_file = dest / "layout.json"
    previous = layout_file.read_bytes().decode("utf-8")
    output = target.open("xb")
    try:
        with output, (src / target.name).open("rb") as source:
            shutil.copyfileobj(source, output)
        index = layouts(dest, table["models"])
        write(layout_file, json.dumps(index, separators=(",", ":")) + "\n")
        try:
            write(dest / "manifest.json", table)
        except BaseException:
            write(layout_file, previous)
            raise
    except BaseException:
        target.unlink()
        raise
    print("已加入可试用列表，尚未设为默认", entry["id"])
