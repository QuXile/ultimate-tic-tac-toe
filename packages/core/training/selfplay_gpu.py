from time import perf_counter

import numpy as np
import torch

from networks import calibrated, DualNet
from networks.graph import HEADS
from graph_spec import GRAPH
from validation import SEARCH_BATCH


class Evaluator:
    def __init__(self, data, model, temperature):
        self.data = data
        self.model = model
        # 静态推理权重只转换一次，LayerNorm 和输入保持原有精度。
        if data.device == "cuda":
            for layer in model.modules():
                if isinstance(layer, torch.nn.Linear):
                    layer.half()
        self.temperature = temperature

    def forward(self, packed, policy, value):
        with torch.autocast(self.data.device, dtype=torch.float16, enabled=self.data.device == "cuda"):
            wdl, logits = self.model(self.data.unpack(packed, self.model), self.data.edges, self.data.cells)
        probs = (wdl.float() / self.temperature["value"]).softmax(1)
        return logits.float() / self.temperature["policy"], probs[:, 0] - probs[:, 2]


class GraphEvaluator:
    def __init__(self, data, model, temperature):
        self.temperature = temperature
        self.dtype = torch.float16 if data.device == "cuda" else torch.float32
        src, dst, kinds = data.edges.long().unbind(1)
        n = len(data.template)
        adjacency = torch.zeros(len(model.blocks) * HEADS, n*n, device=data.device)
        adjacency.scatter_add_(1, (src*n+dst)[None].expand(len(adjacency), -1), model.relations[kinds].T)
        self.adjacency = adjacency.reshape(-1, HEADS, n, n).to(self.dtype).unbind()
        # 固定图上预投影 32 种动态特征。线节点不随落子改变。
        fixed = data.template.clone()
        xy = fixed[:, 6:8].abs()
        fixed[:, 6] = xy.amax(1)
        fixed[:, 7] = xy.amin(1)
        options = fixed[:90, None].expand(90, 32, GRAPH["width"]).clone()
        options[:, :, 8:13] = data.lookup
        self.cells = model.project(options).to(self.dtype).flatten(0, 1)
        self.offset = 32 * torch.arange(90, device=data.device)
        self.lines = model.project(fixed[90:-1]).to(self.dtype)
        self.global_node = fixed[-1, :13]
        self.model = model.to(self.dtype)

    def forward(self, packed, policy, value):
        n = len(packed)
        bits = packed[:, :90]
        codes = bits + self.offset
        global_features = torch.cat((self.global_node.expand(n, -1), packed[:, 92:].view(torch.float32)), 1)
        context = self.model.project(global_features.to(self.dtype))
        pieces = self.cells.index_select(0, codes.flatten()).view(n, 90, -1)
        x = torch.cat((pieces, self.lines.expand(n, -1, -1), context[:, None]), 1)
        for layer, adj in zip(self.model.blocks, self.adjacency):
            x = layer(x, adj)
        boards = x[:, 81:90]
        cells = x[:, :81]
        if value:
            mask = ((bits[:, :81] & 4) != 0).to(self.dtype)
            pooled = torch.bmm(mask[:, None], cells).squeeze(1) / mask.sum(1, keepdim=True).clamp_min(1)
            h = torch.cat((x[:, -1], boards.mean(1), boards.amax(1), pooled), 1)
            wdl = (self.model.readout(h).float() / self.temperature["value"]).softmax(1)
            value = wdl[:, 0] - wdl[:, 2]
        if policy:
            features = torch.cat((cells.view(n, 9, 9, -1), boards[:, :, None].expand(-1, -1, 9, -1),
                                  boards[:, None].expand(-1, 9, -1, -1),
                                  x[:, -1:, None].expand(-1, 9, 9, -1)), 3)
            policy = self.model.policy(features).view(n, 81).float() / self.temperature["policy"]
        return policy, value


class Inference:
    def __init__(self, capacity, data, roles):
        device = data.device
        self.roles = roles
        self.cuda = device == "cuda"
        if self.cuda and not torch.cuda.is_available():
            raise RuntimeError("CUDA 当前不可用。可用 --set device=cpu 在单独的实验中运行 CPU 对照。")
        if not self.cuda:
            torch.set_num_threads(4)
        self.data = data
        self.models = {}
        self.graphs = {}
        self.capacity = capacity
        self.input = torch.zeros((capacity, 200), dtype=torch.uint8, pin_memory=self.cuda)
        self.output = torch.empty((capacity, 82), dtype=torch.float32, pin_memory=self.cuda)
        self.stream = torch.cuda.Stream() if self.cuda else None
        self.ready = [torch.cuda.Event(), torch.cuda.Event()] if self.cuda and capacity > SEARCH_BATCH else []
        self.prepare_seconds = 0.
        self.reset()

    def reset(self):
        self.calls = self.nodes = self.padded = 0

    @torch.inference_mode()
    def prepare(self, name, size):
        key = name, size
        if key in self.graphs:
            return self.graphs[key]
        start = perf_counter()
        p, v = name
        for k in (p, v):
            if k not in self.models:
                model, temp = calibrated(k, self.roles.get(k, "best"), self.data.device)
                if not hasattr(model, "policy"):
                    raise ValueError(f"{k} 缺少策略头")
                evaluator = GraphEvaluator if isinstance(model, DualNet) else Evaluator
                self.models[k] = evaluator(self.data, model, temp)
        net = self.models[p]
        other = self.models[v]
        fixed = self.input[:size].cuda() if self.cuda else self.input[:size]
        device = torch.empty_like(self.output[:size], device="cuda") if self.cuda else self.output[:size]

        def forward():
            policy, value = net.forward(fixed, True, p == v)
            if p != v:
                _, value = other.forward(fixed, False, True)
            device[:, 0] = value
            device[:, 1:] = policy

        if not self.cuda:
            self.graphs[key] = fixed, device, forward
            self.prepare_seconds += perf_counter()-start
            return self.graphs[key]
        self.stream.wait_stream(torch.cuda.current_stream())
        with torch.cuda.stream(self.stream):
            for _ in range(2):
                forward()
            graph = torch.cuda.CUDAGraph()
            with torch.cuda.graph(graph, stream=self.stream):
                forward()
        self.stream.synchronize()
        self.graphs[key] = fixed, device, graph
        self.prepare_seconds += perf_counter() - start
        return self.graphs[key]

    @torch.inference_mode()
    def run(self, name, count, offset=0, event=None):
        size = min(self.capacity, 1 << (count-1).bit_length() if count <= 32 else (count+31)//32*32)
        fixed, out, graph = self.prepare(name, size)
        self.calls += 1
        self.nodes += count
        self.padded += size
        if not self.cuda:
            graph()
            return
        with torch.cuda.stream(self.stream):
            fixed[:count].copy_(self.input[offset:offset+count], non_blocking=True)
            graph.replay()
            self.output[offset:offset+count].copy_(out[:count], non_blocking=True)
        if event is None:
            self.stream.synchronize()
        else:
            event.record(self.stream)
