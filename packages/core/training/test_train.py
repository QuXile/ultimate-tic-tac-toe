import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import torch

import train
import workspace
from data import Dataset
from graph_spec import GRAPH
from networks.cross_lines import CrossNet
from native_bridge import Engine
from networks.line_lead import LeadNet


class TinyNet(torch.nn.Linear):
    def forward(self, nodes, edges):
        return super().forward(nodes)


class TrainTest(unittest.TestCase):
    def test_selfplay_batches_wait_for_their_own_results(self):
        # 用两批不等长的主机缓冲模拟异步回传，无 CUDA 也能检查读写次序和偏移。
        n = 515
        engine = Engine.__new__(Engine)
        engine.slots = torch.empty(n, dtype=torch.int32).numpy()
        engine.result = torch.empty(n, 85, dtype=torch.int32).numpy()
        gpu = engine.gpu = Mock(cuda=True, ready=[Mock(), Mock()])
        gpu.input = torch.zeros(n, 200, dtype=torch.uint8)
        gpu.output = torch.zeros(n, 82)
        engine.lib, engine.trees = Mock(), None
        events = []

        def search(_, slots, count, pending, limit, cpuct, tactics, noise, inputs, outputs, *rest):
            start = 0 if count == 512 else 512
            self.assertEqual(slots, engine.slots[start:].ctypes.data)
            self.assertEqual((inputs, outputs), (gpu.input[start:].data_ptr(), gpu.output[start:].data_ptr()))
            events.append((count, pending))
            return 0 if pending else count

        engine.lib.search_batch.side_effect = search
        for i, done in enumerate(gpu.ready):
            done.synchronize.side_effect = lambda i=i: events.append(i)
        Engine.search(engine, range(n), "net", 8, 1.5, True)
        self.assertEqual(events, [(512, 0), (3, 0), 0, (512, 512), 1, (3, 3)])
        self.assertEqual([c.args for c in gpu.run.call_args_list],
                         [("net", 512, 0, gpu.ready[0]), ("net", 3, 512, gpu.ready[1])])

    def test_route_inputs_keep_boards_and_global_features(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "cross-lines" / "datasets" / "compact"
            path.mkdir(parents=True)
            spec = GRAPH["rules"]["cross-lines"]
            workspace.write(path / "dataset.json", dict(version=1, digest="test",
                            plan=dict(rule=spec["corpus"], graph=GRAPH["version"])))
            edges = torch.zeros(spec["edges"], 3, dtype=torch.int32)
            edges[2:36:4, 1] = torch.arange(81, 90)
            edges.numpy().tofile(path / "edges.i32")
            torch.zeros(spec["nodes"], GRAPH["width"]).numpy().tofile(path / "template.f32")
            data = Dataset(path)
            frames = torch.zeros(2, 200, dtype=torch.uint8)
            frames[0, :3] = torch.tensor([1, 1, 4])
            frames[1, 89] = 15
            frames[:, 92:].view(torch.float32)[0, 21] = 1 / 224
            net = CrossNet()
            full, short = data.unpack(frames), data.unpack(frames, net)
            self.assertEqual(full.shape[1], spec["nodes"])
            self.assertTrue(torch.equal(short, torch.cat((full[:, :90], full[:, -1:]), 1)))
            for x, y in zip(net.features(full, edges, data.cells), net.features(short, edges, data.cells)):
                self.assertTrue(torch.equal(x, y))

    def test_lead_reply_after_tie_or_free_choice(self):
        # 对方占一、二宫，再占三宫就胜。追平一宫能拆线，送往已满的六宫会放任其连宫。
        nodes = torch.zeros(2, 91, 40)
        edges = torch.zeros(36, 3, dtype=torch.int32)
        edges[2::4, 1] = torch.arange(81, 90)
        nodes[:, 81:83, 9] = nodes[:, 81, 10] = 1
        rest = '......ooo ......oo. xx....... ..xx..... xoxxoooxx xx....... ........x .........'
        for i, first in enumerate(('xx.oo.ooo', '.xxoo.ooo')):
            cells = first + rest.replace(' ', '')
            nodes[i, :81, 8:10] = torch.tensor([[c == 'x', c == 'o'] for c in cells])
            nodes[i, :9, 10] = torch.tensor([c == '.' for c in first])
        f, _ = LeadNet().features(nodes, edges, torch.arange(81))
        # 解除归属、自由选宫、对手能夺宫、对手能连宫。第二行指回刚追平的宫。
        self.assertEqual(f[[0, 1, 0], 0, [2, 0, 5]][:, [12, 20, 24, 25]].tolist(),
                         [[1, 0, 1, 0], [1, 0, 1, 0], [0, 1, 0, 1]])

    @patch.object(torch.cuda, "is_available", return_value=False)
    @patch.object(train, "create", side_effect=lambda *args: TinyNet(2, 3))
    @patch.object(train, "Dataset")
    def test_ema_resume(self, dataset, _create, _gpu):
        # 三批含未满的尾批。验证与训练分开构造，全部在临时目录中完成。
        data = dataset.return_value
        data.rule, data.device, data.digest = "standard", "cpu", "test"
        x = torch.tensor([[1., 0.], [1., 1.], [0., 1.], [-1., 0.], [0., -1.]])
        data.training_targets.return_value = (torch.tensor([0, 0, 1, 2, 2]), torch.ones(5))
        val = torch.tensor([[2., 0.], [0., 2.], [-1., -1.]])
        data.packed.side_effect = lambda split, **kw: x if split == "train" else torch.zeros(3, 81, dtype=torch.uint8)
        data.unpack.side_effect = lambda frames, net=None: frames if frames.dtype == torch.float32 else val
        data.labels.return_value, data.moves.return_value = [0, 1, 2], [1, 2, 3]

        def run(name, decay=0, stop=0, patience=0):
            job = dict(id="standard/runs/" + name,
                       config=dict(arch="graph-v1", width=2, depth=1, heads="value", seed=23,
                                   dataset="standard/datasets/test", batch=2, epochs=3, weight=1.,
                                   valueWeight=1., rates=.03, emaDecay=decay, patience=patience))
            job["network"] = {k: job["config"][k] for k in ("arch", "width", "depth", "heads")}
            path = workspace.folder(job["id"])
            path.mkdir(parents=True)
            if stop:
                def interrupt(file, obj):
                    workspace.write(file, obj)
                    if file.name == "manifest.json" and job["checkpoints"]["last"]["epoch"] == stop:
                        raise InterruptedError

                with patch.object(train, "write", interrupt), self.assertRaises(InterruptedError):
                    train.train(job)
                job = workspace.read(path / "manifest.json")
            result = train.train(job)
            state = torch.load(path / job["checkpoints"]["last"]["file"], weights_only=True)
            self.assertEqual(workspace.read(path / "history.json"), dict(history=state["history"], best=state["best"]))
            self.assertEqual(result["epochs"], state["epoch"])
            return state

        with TemporaryDirectory() as root, patch.object(workspace, "ROOT", Path(root)), patch("builtins.print"):
            original = run("raw")
            full = run("full", .8)
            again = run("resume", .8, stop=1)
            with patch.object(train, "validation", return_value=lambda net: dict(score=1., value=1.)):
                self.assertEqual(run("early", .8, stop=2, patience=1)["epoch"], 2)
                self.assertEqual(run("final", .8, stop=3)["epoch"], 3)

        self.assertNotIn("trainModel", original)
        self.assertEqual(again["averaged"], 9)
        self.assertEqual(again["history"][-1]["unaveraged"]["score"], original["history"][-1]["score"])
        self.assertNotEqual(again["history"][-1]["score"], original["history"][-1]["score"])
        for name, value in original["model"].items():
            self.assertTrue(torch.equal(again["trainModel"][name], value))
            self.assertTrue(torch.equal(again["model"][name], full["model"][name]))
