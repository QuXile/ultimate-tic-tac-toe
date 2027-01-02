import io
import json
import os
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import cli
from asset_review import archived_models
from graph_spec import GRAPH, check_network
from reports import display, measurements
from task_specs import capabilities
import workspace as ws


class ReadOnlyPlans(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "research"
        for context in (patch.dict(os.environ, UTTT_DATA_DIR=str(self.root)), patch.object(ws, "ROOT", self.root),
                        patch.object(cli, "ROOT", self.root)):
            context.start()
            self.addCleanup(context.stop)

    def cli(self, *args):
        buf = io.StringIO()
        with patch.object(sys, "argv", ["cli.py", *args]), redirect_stdout(buf):
            cli.main()
        return json.loads(buf.getvalue())

    def plan(self, task, *values, rule="standard"):
        options = [arg for value in values for arg in ("--set", value)]
        return self.cli("plan", task, rule, *options)

    def asset(self, key, task, *, parents=(), status="complete", result=None, metadata=None, **config):
        path = ws.folder(key)
        path.mkdir(parents=True)
        refs = {p: ws.sha(ws.folder(p) / "manifest.json") for p in parents}
        job = dict(id=key, schema=1, title=task, task=task, config=config, status=status, result=result or {},
                   parents=refs, **(metadata or {}))
        if task == "openings":
            ws.write(path / "openings.json", [[1, 9, 0, 3, 27, 4]])
        if task == "solve":
            ws.write(path / "config.json", config)
        job["files"] = ws.inventory(path)
        ws.write(path / "manifest.json", job)
        return job

    def test_collection_dry_run_never_allocates_or_creates_library(self):
        args = ["collect", "cross-lines", "--set", "games=2000"]
        with patch.object(cli, "allocate", side_effect=AssertionError), patch.object(cli, "begin", side_effect=AssertionError):
            plan = self.cli("plan", *args)
            self.assertEqual(self.cli(*args, "--dry-run"), plan)
        self.assertEqual(plan["name"], "pilot")
        self.assertEqual(plan["config"]["seed"], 821000000)
        self.assertEqual(plan["config"]["budget"]["late"]["depth"], 16)
        self.assertEqual(plan["config"]["minimaxChance"], .9)
        self.assertEqual(sum(plan["goals"].values()), 2000)
        self.assertNotIn("id", plan)
        self.assertFalse(self.root.exists())

    def test_plan_and_execution_share_config_and_parents(self):
        source = "standard/games/teacher-001"
        self.asset(source, "collect")
        args = ["prepare", "standard", "--set", "sampling=dense", "--name", "trial"]
        plan = self.cli("plan", *args)
        with patch.object(cli, "begin") as begin, patch.object(cli, "start") as start:
            with patch.object(sys, "argv", ["cli.py", *args]):
                cli.main()
        begin.assert_called_once_with("standard/datasets/trial-001", plan)
        self.assertEqual(plan["parents"], [source])
        start.assert_called_once_with("standard/datasets/trial-001", False)

    def test_bad_arguments_cannot_silently_start_a_job(self):
        with patch.object(cli, "begin", side_effect=AssertionError), redirect_stderr(io.StringIO()):
            for flag in ("--all", "--quick", "extra"):
                with self.subTest(flag=flag), self.assertRaises(SystemExit):
                    self.cli("collect", "standard", flag)
            for option in ("label=42", "description=NaN", "identifier=auto"):
                with self.subTest(option=option), self.assertRaises(ValueError):
                    self.cli("export", "standard", "--set", "model=run", "--set", option)
            with self.assertRaisesRegex(ValueError, "identifier"):
                self.cli("plan", "export", "standard", "--id", "test.1", "--set", "model=run")
        self.assertFalse(self.root.exists())

    def test_limits_before_loading_datasets(self):
        cases = [
            ("solve", "训练集", ["split=test"], ["extra=2"]),
            ("match", "偶数", ["openings=starts"], ["games=3"]),
            ("train", "网络|架构|epochs|batch|rates|学习率", [], ["arch=local-routes-v1", "epochs=true", "batch=0", "rates=[1]"]),
            ("openings", "plies|首步|开局", [], ["plies=[0,12]"]),
            ("train", "optimalWeight", ['solved=["proofs"]'],
             ["optimalWeight=" + v for v in ("true", "null", "-0.5", "NaN", "1e309", "bad")]),
            ("train", "emaDecay", [], ["emaDecay=" + v for v in ("true", "1", "null", "-0.1", "NaN")]),
            ("train", "siblingWeight", ["successors=a", "successorSamples=4", "siblingWeight=1"],
             ["siblingWeight=-1", "siblingWeight=true", "siblingWeight=NaN", "successorSamples=3", "batch=33", "batch=0"]),
            ("train", "siblingReference", [], ["siblingReference=run"]),
            ("evaluate", "webVisits", [],
             ["webVisits=[1]", "webVisits=[0,0]", "webVisits=[3]", "webVisits=[16385]", "webVisits=[true]",
              "webVisits=[]"]),
            ("evaluate", "workers", ["webVisits=[0,32]"], ["workers=0", "workers=true"]),
            ("evaluate", "children", ["webVisits=[0,32]"], ["children=false"]),
            ("solve", "extra", [], ["extra=256"]),
            ("label", "extra", [], ["extra=8000001", "extra=-1"]),
            ("selfplay", "batch", ["model=net"], ["batch=1025"]),
            ("selfplay", "batch", ["model=net", "device=cpu"], ["batch=513"]),
            ("duel", "batch", ["model=net", "openings=starts"], ["batch=513"]),
            ("forecast", "limits", [], ["limits=[4000001]"]),
            ("forecast", "limits", ["model=net"], ["limits=[16385]"]),
            ("match", "late|after|iterations|未知", ["openings=starts"],
             ['first={"after":0}', 'first={"late":{}}', 'first={"engine":1,"iterations":8000001}',
              'first={"engine":0,"depth":3,"after":0,"late":{"depth":2,"typo":1}}']),
            ("collect", "engine|after|foo", [], ['budget={"engine":0}', "budget={}", "foo=42"]),
        ]
        for task, message, base, values in cases:
            for value in values:
                with self.subTest(value=value), self.assertRaisesRegex(ValueError, message):
                    self.plan(task, *base, value)
        self.assertFalse(self.root.exists())

    def test_exclusion_ancestry_and_first_move_diagnostics(self):
        held = "standard/evaluations/reserved"
        data = "standard/datasets/sampled-001"
        self.asset(held, "openings")
        self.asset(data, "prepare", exclude=[held])
        plan = self.plan("solve")
        self.assertEqual(plan["config"]["exclude"], [held])
        self.assertEqual(plan["roles"][held], "排除")
        plan = self.plan("openings", "count=16", "plies=[0,1]")
        self.assertNotIn("seed", plan["config"])
        self.assertNotIn("exclude", plan["config"])
        self.assertIn("诊断", plan["title"])
        self.asset("standard/games/teacher-001", "collect")
        other = "standard/evaluations/extra"
        self.asset(other, "openings")
        plan = self.plan("prepare", "split=" + data, 'exclude=["extra","reserved"]')
        self.assertEqual(plan["config"]["exclude"], [held, other])
        self.assertEqual(plan["reuse"]["added"], [other])
        with self.assertRaisesRegex(ValueError, "隔离"):
            self.plan("prepare", 'exclude=["teacher-001"]')
        for rows, reason in (([[], [0]], "首步诊断"), ({"starts": [[0]]}, "落点序列"), ([[3, 3]], "落点序列")):
            ws.write(ws.folder(other) / "openings.json", rows)
            with self.subTest(rows=rows), self.assertRaisesRegex(ValueError, reason):
                self.plan("prepare", 'exclude=["extra"]')

    def test_inherit_old_exclusions_only_for_registered_batches(self):
        profile = ws.read(ws.HERE / "imported-sampling.json")["local-lines"]
        key, (origin, digest) = next(iter(profile["batches"].items()))
        self.asset(profile["dataset"], "prepare")
        batch = self.asset(key, "selfplay", metadata={"imported": True})
        held = next(iter(profile["exclude"]))
        self.asset(held, "openings")

        def plan(sha):
            batch["files"]["games.jsonl"] = dict(origin=[origin], sha256=sha)
            ws.write(ws.folder(key) / "manifest.json", batch)
            return self.plan("mix", "batches=" + json.dumps([key]), rule="local-lines")

        with self.assertRaisesRegex(ValueError, "采样清单"):
            plan("other")
        self.assertEqual(plan(digest)["roles"][held], "历史排除")

    def test_lead_duel_binds_both_searches(self):
        key = "line-lead/evaluations/pairs"
        self.asset(key, "openings")
        args = ["web-duel", "model=minimax", "games=2", "openings=pairs"]
        models = self.plan(*args, rule="line-lead")["models"]
        self.assertEqual(models, {"model": dict(engine="minimax", strategy="line"),
                                  "opponent": dict(engine="mcts", strategy="line")})
        (ws.folder(key) / "openings.json").unlink()
        with self.assertRaisesRegex(ValueError, "换边起点"):
            self.plan(*args, rule="line-lead")

    def test_wrong_rule_status_split_and_dataset_are_rejected(self):
        data = "standard/datasets/sampled-001"
        self.asset(data, "prepare")
        self.asset("standard/labels/played-001", "played", dataset=data)
        self.asset("local-lines/datasets/other", "prepare")
        self.asset("standard/datasets/partial", "prepare", status="paused")
        for other in ("other", "partial"):
            with self.subTest(other=other), self.assertRaises(ValueError):
                self.plan("solve", "dataset=" + other)
        for key, source, split in (("leak", data, "test"), ("misaligned", "standard/datasets/other", "train")):
            asset = "standard/labels/" + key
            self.asset(asset, "solve", dataset=source, split=split)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.plan("train", 'solved=["' + key + '"]')
        extra = "standard/labels/branches"
        self.asset(extra, "solve", dataset=data, split="train", extra=3)
        with self.assertRaisesRegex(ValueError, "直接求解"):
            self.plan("successors", 'solved=["branches"]')

    def test_successors_must_exclude_each_mixed_batch(self):
        data = "standard/datasets/sampled-001"
        self.asset(data, "prepare")
        self.asset("standard/labels/played-001", "played", dataset=data)
        games = ["standard/games/one", "standard/games/two"]
        self.asset("standard/datasets/mixed", "mix", dataset=data, batches=games)
        self.asset("standard/labels/partial", "successors", dataset=data, exclude=games[:1])
        self.asset("standard/labels/clean", "successors", dataset=data, exclude=games)
        with self.assertRaisesRegex(ValueError, "全部自弈批次"):
            self.plan("train", "mix=mixed", "successors=partial")
        self.plan("train", "mix=mixed", "successors=clean")

    def test_export_roles_and_calibration_are_fixed(self):
        self.asset("local-lines/datasets/sampled-001", "prepare")
        key = "local-lines/runs/raw"
        self.asset(key, "train", metadata={"checkpoints": {"last": dict(epoch=5, sha256="abc")}})
        self.asset("local-lines/models/bound", "export", role="last", checkpoint=key)
        cfg = self.plan("evaluate", "model=bound", rule="local-lines")["config"]
        self.assertEqual(cfg["role"], "last")
        self.assertNotIn("calibration", cfg)
        for opt in ("role=best", "calibration=draw"):
            with self.assertRaises(ValueError):
                self.plan("evaluate", "model=bound", opt, rule="local-lines")

    def test_model_roles_are_resolved_by_head(self):
        data = "standard/datasets/sampled-001"
        self.asset(data, "prepare")
        self.asset("standard/labels/played-001", "played", dataset=data)
        key = "standard/runs/teacher"
        checkpoints = {role: dict(epoch=i, sha256=str(i)) for i, role in enumerate(("best", "last"), 1)}
        run = self.asset(key, "train", metadata=dict(network={"heads": "value"}, checkpoints=checkpoints))
        with self.assertRaisesRegex(ValueError, "双头"):
            self.plan("train", 'teachers=["teacher"]', "distill=0.1")
        run["network"]["heads"] = "dual"
        ws.write(ws.folder(key) / "manifest.json", run)
        self.asset("standard/models/value", "export", role="last", checkpoint=key,
                   calibration="draw", metadata=dict(network=run["network"]))
        models = self.plan("selfplay", "model=value", "policy=teacher")["models"]
        self.assertEqual([models[h]["epoch"] for h in ("policy", "value")], [1, 2])
        self.assertEqual(models["value"]["calibration"], "draw")

    def test_audit_uses_manifest_links_and_finds_changed_files(self):
        data = "standard/datasets/sampled-001"
        self.asset(data, "prepare")
        run = self.asset("standard/runs/fresh", "train", parents=[data], dataset=data)
        ws.write(ws.folder(run["id"]) / "extra.json", {})
        before = self.root_files()
        rows = {r["id"]: r for r in self.cli("audit", "--json")["items"]}
        self.assertEqual(rows[data]["usedBy"], [run["id"]])
        self.assertGreater(rows[run["id"]]["bytes"], 0)
        self.assertIn("extra.json", rows[run["id"]]["issues"][0])
        self.assertEqual(before, self.root_files())
        with self.assertRaises(ValueError):
            display("audit", output=self.root / "report.json")
        dest = self.root.parent / "audit.json"
        with redirect_stdout(io.StringIO()):
            display("audit", output=dest)
        with self.assertRaises(FileExistsError):
            display("audit", output=dest)
        self.assertEqual(ws.read(dest)["summary"]["count"], 2)
        ws.folder("standard/models/no-manifest").mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "缺少清单"):
            self.cli("audit", "--json")

    def root_files(self):
        return {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def test_history_filter_is_reversible_and_does_not_change_storage(self):
        old, item = next(iter(archived_models().items()))
        job = self.asset(old, "export", onnx="export/model.onnx")
        self.assertEqual(self.cli("list", "--kind", "models", "--json")[0]["id"], old)
        job["files"]["export/model.onnx"] = dict(sha256=item["sha256"], size=0)
        ws.write(ws.folder(old) / "manifest.json", job)
        active = "standard/models/my-export"
        self.asset(active, "export")
        before = self.root_files()
        args = ["list", "--kind", "models", "--json"]
        self.assertEqual([r["id"] for r in self.cli(*args)], [active])
        self.assertEqual(len(self.cli(*args, "--all")), 2)
        self.assertEqual(self.cli("info", old)["id"], old)
        self.assertEqual(self.root_files(), before)

    def test_incompatible_resume_preserves_snapshot_and_pause(self):
        key = "standard/evaluations/paused"
        job = self.asset(key, "duel", status="paused")
        snapshot = self.root / "sources" / "old.zip"
        snapshot.parent.mkdir()
        snapshot.write_bytes(b"old")
        job["source"] = dict(core="old", required="original", archive=ws.sha(snapshot), runtime={})
        ws.write(ws.folder(key) / "manifest.json", job)
        (ws.folder(key) / "pause").touch()
        before = self.root_files()
        with patch.object(ws, "source_snapshot", return_value=("new", "changed", {})), \
                patch.object(ws, "environment", return_value={}), patch.object(cli, "run") as run:
            row, = self.cli("audit", key)["items"]
            self.assertTrue(row["provenance"]["snapshotMatches"])
            self.assertTrue(row["provenance"]["runtimeMatches"])
            self.assertFalse(row["provenance"]["requiredMatches"])
            with self.assertRaisesRegex(ValueError, "源码已改变"):
                cli.execute(key, resume=True)
            run.assert_not_called()
        self.assertEqual({k: v for k, v in self.root_files().items() if k.suffix != ".lock"}, before)

    def test_audit_flags_damaged_dependencies_and_snapshots(self):
        key = "standard/runs/changed"
        parent = self.asset("standard/datasets/source", "prepare")
        self.asset(key, "train", parents=[parent["id"]], metadata=dict(source=dict(core="missing", archive="absent"),
                   checkpoints={"best": dict(file="lost.pt", epoch=1, sha256="absent")}))
        ws.write(ws.folder(parent["id"]) / "manifest.json", dict(parent, title="changed"))
        row, = self.cli("audit", key)["items"]
        self.assertEqual(len(row["issues"]), 3)
        self.assertEqual(row["provenance"]["level"], "需复核")

    def test_selfplay_throughput_requires_all_sessions(self):
        key = "standard/games/round"
        batch = self.asset(key, "selfplay", result=dict(games=2, frames=40))
        timing = ws.folder(key) / "timing.jsonl"
        parts = [dict(started_from=i, completed=i+1, new_games=1, moves=30, seconds=i+2) for i in range(2)]
        mix = self.asset("standard/datasets/mix", "mix", parents=[key])
        path = ws.folder(mix["id"])
        ws.write(path / "meta.json", dict(n=30, totals=dict(frames=40, retained=35)))
        mix["files"] = ws.inventory(path)
        for start in (0, 1):
            timing.write_text("\n".join(map(json.dumps, parts[start:])), encoding="utf8")
            batch["files"] = ws.inventory(timing.parent)
            counts = measurements(mix, {key: batch})["frames"]
            if start:
                self.assertNotIn("perSecond", counts)
            else:
                self.assertEqual(counts["perSecond"], dict(searched=12, recorded=8, retained=7, positions=6))

    def test_report_distinguishes_diagnostics_and_excludes_partial_results(self):
        starts = self.asset("standard/evaluations/first", "openings", plies=[0, 1])
        paired = dict(pairs=1, wdl=[1, 0, 1])
        game = self.asset("standard/evaluations/match", "duel", openings=starts["id"],
                          result=dict(arena=paired), games=2, seed=201)
        jobs = {starts["id"]: starts, game["id"]: game}
        row = measurements(game, jobs)
        self.assertEqual(row["wdl"], paired["wdl"])
        self.assertIn("诊断", row["diagnostic"])
        for state in ("paused", "failed"):
            self.assertNotIn("wdl", measurements(dict(game, status=state), jobs))
        self.assertNotIn("wdl", measurements(dict(game, config=dict(games=4)), jobs))

    def test_report_requires_consistent_pairs_and_preserves_the_teacher_sides(self):
        wdl = [1, 0, 1]
        sides = [[1, 0, 0], [0, 0, 1]]
        game = self.asset("standard/evaluations/teacher", "match", result=dict(wdl=wdl, bySide=sides))
        row = measurements(game, {})
        self.assertEqual([row["asX"], row["asO"]], sides)
        self.assertEqual(row["pairs"], 1)
        for result in (dict(wdl=[1, 0, 0]), dict(wdl=[2, -1, 1]), dict(wdl=wdl, bySide=[wdl, [0, 0, 0]]),
                       dict(wdl=wdl, asX=sides[0], asO=sides[0]), dict(wdl=wdl, pairs=True)):
            with self.subTest(result=result):
                self.assertNotIn("wdl", measurements(dict(game, result=result), {}))

    def test_report_does_not_attribute_parity_to_a_different_model(self):
        model = self.asset("standard/models/candidate", "export", onnx="export/model.onnx")
        model["files"] = {"export/model.onnx": dict(sha256="original")}
        ws.write(ws.folder(model["id"]) / "manifest.json", model)
        test = self.asset("standard/evaluations/parity", "parity", model=model["id"], parents=[model["id"]])
        test["files"] = {"report.json": {}}
        jobs = {m["id"]: m for m in (model, test)}
        report = ws.folder(test["id"]) / "report.json"
        ws.write(report, {"sha256": "different"})
        self.assertIn("摘要", measurements(test, jobs)["check"]["error"])
        ws.write(report, {"builtin": False})
        self.assertIn("browser", measurements(test, jobs)["check"])
        ws.write(ws.folder(model["id"]) / "manifest.json", dict(model, title="changed"))
        self.assertNotIn("browser", measurements(test, jobs)["check"])

    def test_failed_promotion_restores_the_original_package(self):
        import export
        job = self.asset("standard/models/draft", "export", result=dict(sha256="test"))
        source = ws.folder(job["id"]) / "export"
        source.mkdir()
        ws.write(source / "manifest.json", dict(models=[dict(id="standard-draft", asset=job["id"], sha256="test")]))
        (source / "standard-draft.onnx").write_bytes(b"draft")
        job["files"] = ws.inventory(source.parent)
        ws.write(source.parent / "manifest.json", job)
        dest = self.root / "apps/web/models/builtin"
        dest.mkdir(parents=True)
        ws.write(dest / "layout.json", "{ }\r\n")
        ws.write(dest / "manifest.json", {"models": []})
        before = self.root_files()

        def fail_manifest(path, contents):
            if path.name == "manifest.json":
                raise OSError("写入失败")
            ws.write(path, contents)

        with patch.object(export, "PROJECT", self.root), patch.object(export, "layouts", return_value={"new": {}}), \
                patch.object(export, "write", side_effect=fail_manifest), self.assertRaisesRegex(OSError, "写入失败"):
            export.promote(job["id"])
        self.assertEqual(self.root_files(), before)

    def test_tasks_graph_and_chain(self):
        review = next(r for r in capabilities() if r["task"] == "evaluate")
        self.assertEqual({k for k, v in review["rules"].items() if "webVisits" in v["parameters"]},
                         {"standard", "line-lead", "local-lines", "cross-lines"})
        available = {r["task"] for r in capabilities("cross-lines")}
        self.assertIn("duel", available)
        self.assertTrue(available.isdisjoint({"forecast", "calibrate"}))
        derive = next(r for r in capabilities() if r["task"] == "successors")
        train = next(r for r in capabilities() if r["task"] == "train")
        self.assertEqual(set(derive["rules"]), {"standard", "cross-lines"})
        self.assertEqual({k for k, v in train["rules"].items() if "successors" in v["parameters"]},
                         set(derive["rules"]))
        search = next(r for r in capabilities() if r["task"] == "label")
        self.assertEqual(set(search["rules"]), set(ws.RULES))
        for path in (ws.HERE / "recipes").glob("*/*.json"):
            spec = ws.read(path)
            check_network(path.parent.name, spec)
        self.assertEqual(GRAPH["heads"]["dual"]["outputs"], ["wdl", "policy"])
        items = [ws.read(ws.HERE / "recipes/cross-lines" / (name + ".json")) for name in ("routes-focus15", "routes-next")]
        self.assertEqual([(i["parent"], i["role"]) for i in items],
                         [("cross-lines/runs/routes-main-001", "best"), ("cross-lines/runs/routes-focus15-001", "last")])

    def test_graph_width_and_cross_line_kernel_limits(self):
        from weights import layout
        spec = dict(arch="graph-v1", heads="dual", width=63, depth=5, encoding=GRAPH["encoding"])
        with self.assertRaisesRegex(ValueError, "width"):
            check_network("cross-lines", spec)
        spec["width"] = 64
        check_network("cross-lines", spec)
        model = self.root.parent / "candidate.onnx"
        model.write_bytes(b"candidate")
        entry = dict(asset="cross-lines/models/candidate", network=spec, sha256=ws.sha(model))
        self.assertIsNone(layout(model, entry))
