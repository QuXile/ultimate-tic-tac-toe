import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import torch

import cli
import train
import workspace


class TinyNet(torch.nn.Linear):
    def forward(self, nodes, edges):
        return super().forward(nodes)


class TrainTest(unittest.TestCase):
    def test_ema_settings(self):
        for value in ("true", "1", "null", "-0.1", "NaN"):
            args = SimpleNamespace(action="train", key="standard", rule=None, recipe="routes",
                                   title="", set=["emaDecay=" + value])
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "emaDecay"):
                cli.settings(args)

    @patch.object(torch.cuda, "is_available", return_value=False)
    @patch.object(train, "create", side_effect=lambda *args: TinyNet(2, 3))
    @patch.object(train, "Dataset")
    def test_ema_resume(self, dataset, _create, _gpu):
        # 三批含未满的尾批。验证与训练分开构造，全部在临时目录中完成。
        data = dataset.return_value
        data.rule, data.device, data.digest = "standard", "cpu", "test"
        x = torch.tensor([[1., 0.], [1., 1.], [0., 1.], [-1., 0.], [0., -1.]])
        data.nodes.side_effect = lambda split, ids: x[ids]
        data.training_targets.return_value = (torch.tensor([0, 0, 1, 2, 2]), torch.ones(5))
        data.packed.return_value = torch.zeros(3, 81, dtype=torch.uint8)
        data.unpack.return_value = torch.tensor([[2., 0.], [0., 2.], [-1., -1.]])
        data.labels.return_value, data.moves.return_value = [0, 1, 2], [1, 2, 3]

        def run(name, decay=0, stop=False):
            job = dict(id="standard/runs/" + name,
                       config=dict(arch="graph-v1", width=2, depth=1, heads="value", seed=23,
                                   dataset="standard/datasets/test", batch=2, epochs=3, weight=1.,
                                   valueWeight=1., rates=.03, emaDecay=decay))
            path = workspace.folder(job["id"])
            path.mkdir(parents=True)
            if stop:
                record = train.record

                def interrupt(*args):
                    record(*args)
                    raise InterruptedError

                with patch.object(train, "record", interrupt), self.assertRaises(InterruptedError):
                    train.train(job)
                job = workspace.read(path / "manifest.json")
            train.train(job)
            return torch.load(path / job["checkpoints"]["last"]["file"], weights_only=True)

        with TemporaryDirectory() as root, patch.object(workspace, "ROOT", Path(root)), patch("builtins.print"):
            original = run("raw")
            full = run("full", .8)
            again = run("resume", .8, True)

        self.assertNotIn("trainModel", original)
        self.assertEqual(again["averaged"], 9)
        self.assertEqual(again["history"][-1]["unaveraged"]["score"], original["history"][-1]["score"])
        self.assertNotEqual(again["history"][-1]["score"], original["history"][-1]["score"])
        for name, value in original["model"].items():
            self.assertTrue(torch.equal(again["trainModel"][name], value))
            self.assertTrue(torch.equal(again["model"][name], full["model"][name]))
