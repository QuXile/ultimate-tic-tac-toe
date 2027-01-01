"""为内置推理内核生成权重索引。只读 ONNX，推理仍使用原文件中的 float32 权重。"""
import hashlib
import json
from pathlib import Path

import onnx
from onnx import numpy_helper
from graph_spec import GRAPH


def layout(path, entry):
    spec = entry["network"]
    kernel = {
        ("graph-v1", 64, 5): "graph",
        ("local-routes-v1", 64, 5): "local-full",
        ("lead-routes-v1", 64, 5): "lead-full",
        ("cross-routes-v1", 64, 5): "cross-full",
        ("local-routes-v1", 48, 4): "local-light",
        ("standard-routes-v1", 64, 5): "standard-full",
        ("standard-routes-v1", 48, 5): "standard-light",
    }.get((spec["arch"], spec["width"], spec["depth"]))
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise ValueError(f"{path} 与发布权重不匹配")
    if not kernel or spec["encoding"] != GRAPH["encoding"]:
        return None
    # The graph kernel only supports the two smaller topologies. Cross routes have a separate kernel.
    if kernel == "graph" and entry["asset"].startswith("cross-lines/"):
        return None
    graph = onnx.load_from_string(data).graph
    tensors = {x.name: x for x in graph.initializer}
    route = kernel != "graph"
    if route != ("model.lines" in tensors) or (not route and "model.relations" not in tensors):
        raise ValueError(f"{path} 与申明的架构不匹配")
    values = {v.output[0]: numpy_helper.to_array(v.attribute[0].t) for v in graph.node if v.op_type == 'Constant'}
    scales = {n.output[0]: float(values[n.input[1]]) for n in graph.node
              if n.op_type == 'Div' and n.output[0] in ('wdl', 'policy')}
    if 'wdl' not in scales or not all(0 < t < 10 for t in scales.values()):
        raise ValueError(path)
    ranges = []

    def add(name, *shape, transpose=False):
        t = tensors.pop(name)
        pos = data.find(t.raw_data)
        if tuple(t.dims) != shape or t.data_type != 1 or not t.raw_data or pos < 0:
            raise ValueError((name, path))
        ranges.append([pos, *shape] if transpose else [pos, len(t.raw_data)//4])

    matrices = [n.input[1] for n in graph.node if n.op_type == 'MatMul' and n.input[1] in tensors]
    width, hidden = 64, 64
    if route:
        width, depth = spec["width"], spec["depth"]
        hidden = 2*width

        def line_map(name, shape):
            matrix = numpy_helper.to_array(tensors[name])
            matches = {k for k in matrices if k in tensors and tuple(tensors[k].dims) == shape[::-1]}
            if matrix.shape != shape or len(matches) != 1:
                raise ValueError(f"{path} 的 {name} 维度不匹配")
            transpose = tensors.pop(matches.pop())
            if not (numpy_helper.to_array(transpose) == matrix.T).all():
                raise ValueError(f"{path} 的 {name} 与转置不匹配")

        line_map('model.lines', (8, 9))
        add('model.lines', 8, 9)
        channels = {"local": 32, "lead": 64, "standard": 72, "cross": 48}[kernel.split("-")[0]]
        if kernel == "cross-full":
            line_map('model.spanning', (152, 81))
            del tensors['model.spanning']
        matrices = [k for k in matrices if k in tensors]
        add(matrices[0], channels, width)
        add('model.project.bias', width)
        parts = (('pair', width, hidden), ('board.0', 3*width, width),
                 ('board.2', width, hidden), ('mix', width, width))
        for i in range(depth):
            prefix = f'model.blocks.{i}.'
            add(prefix+'norm.weight', width)
            add(prefix+'norm.bias', width)
            for k, (part, rows, cols) in enumerate(parts):
                add(matrices[1 + 4*i + k], rows, cols)
                add(prefix+part+'.bias', cols)
    else:
        norm = [n for n in graph.node if n.op_type == 'LayerNormalization']
        bias = [n.input[2] for n in graph.node if n.op_type == 'Gemm' and n.input[2] in tensors
                and list(tensors[n.input[2]].dims) == [128, 1]]
        add('model.relations', 10, 20)
        add(matrices[0], GRAPH["width"], 64)
        add('model.project.bias', 64)
        for i in range(5):
            prefix = f'model.blocks.{i}.'
            add(norm[i].input[1], 64)
            add(norm[i].input[2], 64)
            add(prefix+'message.weight', 64, 64, transpose=True)
            add(prefix+'update.0.weight', 64, 128, transpose=True)
            add(bias[i], 128, 1)
            add(prefix+'update.2.weight', 64, 64, transpose=True)
            add(prefix+'update.2.bias', 64)

    add('model.readout.0.weight', 4*width)
    add('model.readout.0.bias', 4*width)
    add('model.readout.1.weight', hidden, 4*width, transpose=True)
    add('model.readout.1.bias', hidden)
    add('model.readout.3.weight', 3, hidden, transpose=True)
    add('model.readout.3.bias', 3)
    if route:
        add('model.policy.0.weight', width)
        add('model.policy.0.bias', width)
        add(matrices[-2], width, width)
        add('model.policy.1.bias', width)
        add(matrices[-1], width, 1)
    elif 'policy' in scales:
        add('model.policy.0.weight', 256)
        add('model.policy.0.bias', 256)
        add(matrices[1], 256, 64)
        add('model.policy.1.bias', 64)
        add(matrices[2], 64, 32)
        add('model.policy.3.bias', 32)
        add(matrices[3], 32, 1)
    if tensors:
        raise ValueError(list(tensors))
    fingerprint = 0
    for x in data:
        fingerprint = (31 * fingerprint + x) & 0xffffffff
    if ('policy' in scales) != (entry["heads"] == "dual"):
        raise ValueError(f"{path} 的输出头不匹配")
    return dict(kernel=kernel, check=fingerprint, value=scales['wdl'], policy=scales.get('policy', 0), ranges=ranges)


def layouts(root, models):
    return {m['id']: spec for m in models if (spec := layout(root / (m['id'] + '.onnx'), m))}


if __name__ == '__main__':
    root = Path('apps/web/models/builtin')
    table = layouts(root, json.loads((root / 'manifest.json').read_text(encoding="utf-8"))["models"])
    (root / 'layout.json').write_text(json.dumps(table, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
