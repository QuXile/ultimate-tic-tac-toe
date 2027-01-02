"""用微型局面检查逐着标签隔离、策略损失和统计，不读取实验库。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
import torch

from evaluate import after_moves, decision_loss, exact_choices, merged_cases, paired_decisions, web_order
from frames import solved_rows
from label import disagreements
from solve import distinct_branches, unsolved_ids
from successors import proven_children
from targets import SiblingPairs, policy_loss, sibling_loss, training_set
import workspace


def tiny_data(played, frames, votes):
    n = len(frames)
    data = SimpleNamespace(device="cpu", digest="digest", frames={"train": frames},
                           training_targets=lambda: (torch.full((n, 3), 1/3), torch.ones(n)),
                           packed=lambda split, **kw: data.frames[split])
    path = workspace.folder(played)
    path.mkdir(parents=True)
    workspace.write(path / "labels.json", dict(digest=data.digest, n=n))
    np.broadcast_to(np.asarray(votes, np.uint32), (n, 81)).tofile(path / "policy.u32")
    return data


class ProofTargets(unittest.TestCase):
    def test_refresh_only_unproved_disagreements_in_original_row_order(self):
        with TemporaryDirectory() as tmp, patch.object(workspace, "ROOT", Path(tmp)):
            path = Path(tmp)
            data = SimpleNamespace(device="cpu", digest="original", path=path, table=lambda split: range(5))
            frames = np.zeros((5, 200), np.uint8)
            frames[:, :2] = 4
            frames.tofile(path / "train.bin")
            source = "local-lines/labels/initial"
            folder = workspace.folder(source)
            folder.mkdir(parents=True)
            prior = np.zeros((4, 81), np.float32)
            prior[:, :2] = [[.1, .9], [.5, .5], [.2, .8], [.8, .2]]
            def save(ids, digest="original"):
                np.savez(folder / "labels.npz", ids=ids, digest=digest, policy=prior, proof=[2, 2, 0, 2])

            save([3, 0, 2, 1])
            with patch("networks.load", return_value=(None, None)), patch(
                    "data.predict", return_value=(None, torch.tensor([[2., 1.]] * 4))):
                mask, original = disagreements(data, source, "model", "last")
            np.testing.assert_array_equal(np.flatnonzero(mask), [3])
            np.testing.assert_array_equal(original[0], [3, 0, 2, 1])
            for ids, digest in [([1, 1, 2, 3], "original"), ([1, 2, 3, 4], "other")]:
                save(ids, digest)
                with self.assertRaisesRegex(ValueError, "旧搜索策略"):
                    disagreements(data, source, "model", "last")

    def test_loss_counts_the_set_of_best_moves(self):
        # 前两行都将 75% 概率给了保和着，集合损失应相同，模仿损失可以不同。
        x = torch.tensor([[.5, .25, .25], [.125, .625, .25], [.5, .25, .25],
                          [.125, .375, .5]], dtype=torch.double).log().requires_grad_()
        target = torch.tensor([[.9, .1, 0.], [.9, .1, 0.], [0., 0., 0.], [0., 1., 0.]], dtype=x.dtype)
        weight = torch.tensor([1., 1., 0., .5], dtype=x.dtype)
        base = policy_loss(x, target)
        extra = policy_loss(x, target, weight) - base
        self.assertTrue(torch.equal(base, policy_loss(x, target, weight * 0)))
        self.assertNotEqual(base[0], base[1])
        torch.testing.assert_close(extra, -torch.log(x.new_tensor([.75, .75, 1., .375])) *
                                   x.new_tensor([1., 1., 0., .5]))
        extra.sum().backward()
        self.assertTrue(torch.isfinite(x.grad).all())
        self.assertTrue((x.grad[2] == 0).all())
        self.assertGreater(x.grad[1, 2], 0.)
        self.assertLess(x.grad[1, 0], 0.)

    def test_compact_proofs_check_every_cell_before_expansion(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            data = SimpleNamespace(digest="digest", rule="local-lines")
            workspace.write(path / "config.json", dict(split="train"))
            frame = np.zeros((1, 200), np.uint8)
            frame[0, 27:29] = 4

            def read(*values):
                labels = np.array([list(values) + [0] * (9-len(values))])
                np.savez(path / "positions.npz", ids=[0], frames=frame, digest=data.digest, labels=labels)
                return solved_rows(path, data)

            _, _, expanded, best, critical = read(2, 1)
            np.testing.assert_array_equal(expanded[0], [0]*27 + [2, 1] + [0]*52)
            self.assertEqual((best[0], critical[0]), (1, True))
            for bad in ((1, 0), (1, 2, 3), (2, 4), (2, -1), (1, 1.5)):
                with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "合法着"):
                    read(*bad)
            frame.fill(0)
            with self.assertRaisesRegex(ValueError, "无合法着"):
                read(0)

    @patch("targets.TARGET_BATCH", 1)
    def test_only_complete_critical_training_proofs_receive_weight(self):
        with TemporaryDirectory() as tmp, patch.object(workspace, "ROOT", Path(tmp)):
            cfg = dict(heads="dual", weight=.5, valueWeight=1., seed=1, optimalWeight=.75,
                       played="standard/labels/played", solved=["standard/labels/direct", "standard/labels/extra"])
            frames = torch.zeros((3, 200), dtype=torch.uint8)
            frames[:, :3] = 4
            data = tiny_data(cfg["played"], frames, [1, 0, 3] + [0]*78)
            for extra, key in enumerate(cfg["solved"]):
                path = workspace.folder(key)
                path.mkdir()
                workspace.write(path / "config.json", dict(split="train", extra=extra))
                labels = np.zeros((2, 81), dtype=np.uint8)
                labels[:, :3] = [[2, 2, 3], [3, 3, 3]]
                np.savez(path / "positions.npz", ids=[0, 1], labels=labels, digest=data.digest,
                         frames=frames[:2].numpy())
            targets = training_set(data, cfg)
            torch.testing.assert_close(targets.optimal_weight, torch.tensor([.75, 0., 0., .75, 0.]))
            torch.testing.assert_close(targets.values[1], torch.tensor([0., 0., 1.]))
            torch.testing.assert_close(targets.policies[0, :3], torch.tensor([.925, .075, 0.]))
            torch.testing.assert_close(targets.policies[2, :3], torch.tensor([.25, 0., .75]))
            self.assertEqual(targets.policy_weight[-1], 0.)
            self.assertEqual(targets.size, 5)
            self.assertEqual(sorted(targets.order(1)), list(range(targets.size)))
            workspace.write(workspace.folder(cfg["solved"][0]) / "config.json", dict(split="val"))
            with self.assertRaisesRegex(ValueError, "train"):
                training_set(data, cfg)

    def test_proven_successors_only_teach_the_value_head(self):
        ends = np.array([[0, 0, 0, -1, 1, 3]])
        labels = np.array([[1, 2, 3, 0, 1, 2]], dtype=np.uint8)
        y = proven_children(labels, ends, np.array([4]))
        np.testing.assert_array_equal(y, [2, 1, 0])
        with TemporaryDirectory() as tmp, patch.object(workspace, "ROOT", Path(tmp)):
            cfg = dict(heads="dual", weight=1., valueWeight=1., seed=46, optimalWeight=.5,
                       played="standard/labels/a", successors="standard/labels/b",
                       successorSamples=2, successorWeight=.75)
            base = torch.zeros((2, 200), dtype=torch.uint8)
            data = tiny_data(cfg["played"], base, 1)
            destination = workspace.folder(cfg["successors"])
            destination.mkdir()
            for split in ("val", "train"):
                np.savez(destination / "values.npz", split=split, digest=data.digest, values=y,
                         frames=np.zeros((3, 200), dtype=np.uint8))
                if split != "train":
                    with self.assertRaisesRegex(ValueError, "训练分区"):
                        training_set(data, cfg)
            targets = training_set(data, cfg)
            self.assertEqual(targets.size, 4)
            self.assertEqual(targets.values[2:].argmax(1).tolist(), [2, 1, 0])
            self.assertEqual(targets.value_weight.tolist(), [1., 1., .75, .75, .75])
            self.assertFalse(any(t[2:].any() for t in
                                 (targets.policies, targets.policy_weight, targets.optimal_weight)))
            self.assertIsNone(targets.sibling_start)
            sample = targets.order(1)
            np.testing.assert_array_equal(sample, targets.order(1))
            self.assertEqual(len(set(sample)), targets.size)
            self.assertTrue({0, 1}.issubset(sample))

            self.assertIs(data.frames["train"], base)
            self.assertEqual(len(targets.frames), 5)
            self.assertEqual(len(targets.policies), 3)
            self.assertFalse(targets.policy(torch.tensor([2, 4, 3])).any())
            np.savez(destination / "values.npz", split="train", digest=data.digest, values=y,
                     parents=[0, 0, 0], frames=np.zeros((3, 200), dtype=np.uint8))
            targets = training_set(data, dict(cfg, siblingWeight=.8))
            self.assertEqual(targets.sibling_start, 2)
            order = targets.order(1)
            np.testing.assert_array_equal(order[order >= 2], [2, 3])

            # 合并后自弈样本排在配对样本之前，首个自弈策略不能读到哨兵零行。
            mix = "standard/datasets/mixed"
            path = workspace.folder(mix)
            path.mkdir(parents=True)
            np.array([1], np.int32).tofile(path / "overlap.i32")
            one = torch.tensor([[1., 0., 0.]])
            policy = torch.eye(1, 81)
            rows = ({}, base[:1], one, policy, torch.ones((1, 2), dtype=torch.int32))
            with patch("targets.selfplay_targets", return_value=rows):
                combined = training_set(data, dict(cfg, siblingWeight=.8, mix=mix))
            self.assertEqual(combined.sibling_start, 3)
            self.assertEqual(sorted(combined.order(1)), [0, 2, 3, 4])
            torch.testing.assert_close(combined.policy(torch.tensor([2])), policy)
            self.assertFalse(combined.policy(torch.tensor([3, 4, 5])).any())

    def test_siblings_stay_in_same_batch_and_skip_same_result(self):
        parents = np.array([3, 10, 4, 3, 4, 3, 10, 4])
        values = np.array([1, 2, 0, 0, 2, 1, 2, 1], np.uint8)
        sampler = SiblingPairs(parents, values, start=5, count=4)
        for seed in range(5):
            shuffled = sampler.shuffle(np.random.default_rng(seed), np.arange(5))
            np.testing.assert_array_equal(shuffled, sampler.shuffle(np.random.default_rng(seed), np.arange(5)))
            self.assertEqual(len(shuffled), 9)
            np.testing.assert_array_equal(np.sort(shuffled[shuffled < 5]), np.arange(5))
            self.assertLess(shuffled[-1], 5)
            blocks = shuffled[:-1].reshape(-1, 2)
            a, b = (blocks[blocks[:, 0] >= 5]-5).T
            np.testing.assert_array_equal(sorted(parents[a]), [3, 4])
            np.testing.assert_array_equal(parents[a], parents[b])
            np.testing.assert_array_equal(values[a], values[b] + 1)
        for count in (1, 6):
            with self.assertRaises(ValueError):
                SiblingPairs(parents, values, start=5, count=count)

    def test_sibling_reference_changes_only_the_harder_examples(self):
        parents = np.repeat(np.arange(16), 5)
        labels = np.tile([2, 1, 1, 2, 0], 16)
        # 2、1 为最好的两档。对方最乐观的优着是 3，最悲观的次优着是 1。
        scores = np.tile([.1, .2, .8, .9, .02], 16)
        def draw(ref):
            pairs = SiblingPairs(parents, labels, 4, 32, ref)
            return pairs.shuffle(np.random.default_rng(42), np.arange(4)).reshape(-1, 2)
        regular, hard = draw(None), draw(scores)
        other = regular[:, 0] < 4
        np.testing.assert_array_equal(regular[other], hard[other])
        a, b = (hard[~other] - 4).T
        np.testing.assert_array_equal(parents[a], parents[b])
        np.testing.assert_array_equal(parents[a], parents[regular[~other, 0] - 4])
        self.assertTrue(((labels[a] == 2) & (labels[b] == 1)).all())
        self.assertGreaterEqual(((a % 5 == 3) & (b % 5 == 1)).sum(), 8)
        self.assertLessEqual(np.any(regular != hard, axis=1).sum(), 8)
        for ref in (scores[:-1], scores + np.nan):
            with self.assertRaisesRegex(ValueError, "参考网络"):
                draw(ref)

    def test_sibling_loss_uses_opponents_half_draw_score_only_for_paired_children(self):
        logits = torch.tensor([[.3, .4, .3], [.2, .5, .3], [.1, .2, .7], [.6, .3, .1],
                               [.1, .1, .8]], dtype=torch.double).log().requires_grad_()
        ids = torch.tensor([2, 0, 5, 6, 1])
        loss = sibling_loss(logits, ids, 5)
        # 对方预计得分 .20 和 .75，原落子方应取前者。
        self.assertAlmostEqual(loss.item(), np.log1p((.20/.80)/(.75/.25)))
        self.assertGreater(sibling_loss(logits[[0, 1, 3, 2, 4]], ids, 5).item(), loss.item())
        loss.backward()
        self.assertTrue(torch.isfinite(logits.grad).all())
        self.assertTrue((logits.grad[[0, 1, 4]] == 0).all())
        self.assertGreater(logits.grad[2, 0], 0.)
        self.assertLess(logits.grad[3, 0], 0.)

    def test_incremental_proofs_check_every_excluded_frame(self):
        with TemporaryDirectory() as tmp, patch.object(workspace, "ROOT", Path(tmp)):
            key = "standard/labels/done"
            path = workspace.folder(key)
            path.mkdir(parents=True)
            data = np.arange(10, dtype=np.uint8).reshape(5, 2)
            np.savez(path / "positions.npz", ids=[1, 3], frames=data[[1, 3]], digest="d")
            ids = np.array([4, 1, 0, 2])
            np.testing.assert_array_equal(unsolved_ids(ids, data, "d", [key]), [4, 0, 2])
            with self.assertRaisesRegex(ValueError, "不匹配"):
                unsolved_ids(ids, data, "other", [key])
            data[3] = 0
            with self.assertRaisesRegex(ValueError, "不匹配"):
                unsolved_ids(ids, data, "d", [key])

    def test_exclude_held_children_symmetry_and_other_extra_labels(self):
        with TemporaryDirectory() as tmp, patch.object(workspace, "ROOT", Path(tmp)):
            root = Path(tmp)
            # 保留足以检验转向的两种映射。留出局面是己方第 1 格有子，第 2 格合法。
            maps = [list(range(81)), list(reversed(range(81)))] * 4
            workspace.write(root / "d4.json", maps)
            workspace.write(root / "paths.json", [[4]])
            hold = np.zeros((1, 200), dtype=np.uint8)
            hold[0, :2] = [1, 4]
            for split in ("val", "cal", "test"):
                hold.tofile(root / (split + ".bin"))
            frames = np.zeros((6, 200), dtype=np.uint8)
            frames[0, 4] = 2
            frames[1, :2] = 2
            frames[2, 79:81] = 2
            frames[3, 3] = 2
            frames[4, 5] = 2
            frames[5, 75] = 2
            ext = "standard/labels/extra"
            workspace.folder(ext).mkdir(parents=True)
            np.savez(workspace.folder(ext) / "positions.npz", frames=frames[3:4])
            keep = distinct_branches(root, frames, np.ones(6, bool), [ext], protect_children=True)
            np.testing.assert_array_equal(keep, [False, False, False, False, True, False])

    def test_analysis_uses_the_movers_score_and_terminal_result(self):
        # 分别由先手和后手落子。末行只能保和，模型高估了实际会输的一手。
        ends = np.full((3, 81), -1)
        ends[:, :2] = [[1, 0], [0, 2], [3, 0]]
        labels = np.zeros_like(ends)
        labels[:, :2] = [[1, 2], [3, 1], [2, 3]]
        probabilities = np.array([[.25, .6, .15], [.75, .2, .05], [.1, .6, .3]])
        stats = after_moves(ends, np.array([4, 5, 6]), probabilities, labels)
        self.assertEqual(stats["win"], dict(decisions=2, missed=0))
        self.assertEqual(stats["draw"], dict(decisions=1, missed=1))
        self.assertEqual(stats["value"]["n"], 3)
        self.assertAlmostEqual(stats["value"]["accuracy"], 2/3)
        self.assertAlmostEqual(stats["regret"], 50/3)
        self.assertNotIn("optimalMass", stats)
        with self.assertRaisesRegex(ValueError, "终局"):
            after_moves(ends, np.array([5, 5, 6]), probabilities, labels)
        ends[0, 2] = 0
        with self.assertRaisesRegex(ValueError, "合法着"):
            after_moves(ends, np.array([4, 5, 6]), probabilities, labels)

    def test_paired_decisions_count_reversals_and_shared_families(self):
        labels = np.array([[1, 2, 0], [3, 1, 0], [2, 1, 3], [3, 2, 0]], dtype=np.uint8)
        strengths = np.array([[1, 1, 99], [1, 0, 99], [2, 0, 1], [1, 2, 99]])
        current = decision_loss(strengths, labels)
        np.testing.assert_array_equal(current, [0, 100, 50, 0])
        base = np.array([50, 0, 100, 50])
        pair = paired_decisions(current, base, [1, 1, 2, 2])
        self.assertEqual((pair["corrected"], pair["regressed"]), (2, 1))
        self.assertEqual(pair["optimal"]["families"], 2)
        self.assertAlmostEqual(pair["optimal"]["delta"], .25)
        self.assertAlmostEqual(pair["regret"]["delta"], -12.5)
        self.assertEqual(pair["regret"]["ci95"], [-50., 25.])
        self.assertIsNone(paired_decisions(current, base, [1]*4)["regret"]["ci95"])

    def test_web_comparison_uses_distinct_frames(self):
        cases = dict(a=(np.array([3, 5]), np.array([[0, 1, 3], [2, 0, 3]])),
                     b=(np.array([9, 3]), np.array([[2, 1, 3], [0, 1, 3]])))
        ids, labels = merged_cases(cases)
        np.testing.assert_array_equal(ids, [3, 5, 9])
        np.testing.assert_array_equal(labels, [[0, 1, 3], [2, 0, 3], [2, 1, 3]])
        cases["b"][1][1, 1] = 2
        with self.assertRaisesRegex(ValueError, "冲突"):
            merged_cases(cases)

    def test_web_order_preserves_ties_and_rejects_bad_legal_sets(self):
        labels = np.array([[0, 1, 0, 3], [3, 0, 2, 0]])
        rank = web_order([[3, 1], [2, 0]], labels)
        np.testing.assert_array_equal(decision_loss(rank, labels), [100., 0.])
        for bad in ([[3], [2, 0]], [[3, 3], [2, 0]], [[3, 0], [2, 0]], [[3, 1]]):
            with self.assertRaises(ValueError):
                web_order(bad, labels)

    def test_legal_ranking_and_second_choice(self):
        z = np.full((2, 81), 100.)
        z[0, :3], z[1, [1, 11]] = [0., 0., -1.], [1., 0.]
        optimal = np.zeros_like(z, dtype=bool)
        optimal[0, 1:] = z[0, 1:] <= 0
        optimal[1, 1] = True
        stats = exact_choices(z, optimal, np.array([0, 1]), z < 100.)
        self.assertEqual(stats["optimal"], .5)
        self.assertEqual(stats["recoveredBySecond"], 1)
        self.assertEqual(stats["free"], stats["unique"])
        self.assertEqual(stats["forcedBoard"], dict(decisions=1, missed=1))
        self.assertEqual(stats["draw"], dict(decisions=1, missed=0))
        self.assertAlmostEqual(stats["optimalMass"], ((1 + np.exp(-1))/(2 + np.exp(-1)) + 1/(1 + np.exp(-1)))/2)
