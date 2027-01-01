"""Read-only asset inventory. Neither the catalogue nor the original manifests are rewritten."""
from collections import Counter, defaultdict
from functools import lru_cache

import workspace as ws
from task_specs import RESUMABLE


BUILTIN = ws.PROJECT / "apps/web/models/builtin"


def archived_models():
    records = {}
    for item in ws.read(BUILTIN / "archive.json")["models"]:
        key = item["asset"]
        if key in records or "/models/" not in key or not item.get("reason") or len(item.get("sha256", "")) != 64:
            raise ValueError(f"历史模型登记无效 {key}")
        records[key] = item
    return records


def model_sha(job):
    return job.get("files", {}).get(job["config"].get("onnx"), {}).get("sha256")


def history_entry(job, records):
    # An isolated working directory can reuse an ID for unrelated bytes.
    entry = records.get(job["id"])
    if job["task"] == "export" and entry and model_sha(job) == entry["sha256"]:
        return entry


def dependencies(jobs):
    children = defaultdict(list)
    for key, job in jobs.items():
        for parent in job["parents"]:
            children[parent].append(key)
    return children


def bundled_sources(jobs, models):
    used = defaultdict(list)
    for model in models.values():
        stack = [model["asset"]]
        seen = set()
        while stack:
            key = stack.pop()
            if key not in seen:
                used[key].append(model["id"])
                stack.extend(jobs.get(key, {}).get("parents", {}))
                seen.add(key)
    return used


def training_recipes():
    for path in sorted((ws.HERE / "recipes").glob("*/*.json")):
        cfg = ws.read(path)
        if cfg.pop("task", None) == "train":
            cfg.pop("title", None)
            cfg.pop("name", None)
            yield path.parent.name, path.stem, cfg


def recipe_for(job, jobs, recipes):
    cfg = job["config"]
    if job["task"] == "export":
        job = jobs.get(cfg.get("checkpoint"))
        if not job:
            return
    if job["task"] != "train" or "imported" in job:
        return
    for rule, name, params in recipes:
        if job["id"].startswith(rule + "/") and job["config"] == params:
            return name


def audit(jobs, selected):
    history = archived_models()
    builtin = {entry["asset"]: entry for entry in ws.read(BUILTIN / "manifest.json")["models"]}
    used, children = bundled_sources(jobs, builtin), dependencies(jobs)
    recipes = list(training_recipes())
    parents = {key: ws.sha(ws.folder(key) / "manifest.json") for key in jobs}

    @lru_cache(maxsize=None)
    def required(task):
        return ws.source_snapshot(task)[1]

    @lru_cache(maxsize=None)
    def snapshot_sha(digest):
        path = ws.ROOT / "sources" / (digest + ".zip")
        return ws.sha(path) if path.is_file() else None

    runtime = None
    for key in selected:
        job = jobs[key]
        path, state = ws.folder(key), job["status"]
        # Count actual files, including partial outputs of failed or paused tasks.
        sizes = {name: p.stat().st_size for name, p in ws.files(path)}
        stored = job.get("files", {})
        issues = []
        if state in ("complete", "archived"):
            for name in sorted(sizes.keys() | stored.keys()):
                if sizes.get(name) != stored.get(name, {}).get("size"):
                    issues.append("文件缺失、新增或大小变化 " + name)
            if any(p.stat().st_size for p in path.rglob("*-wal")):
                issues.append("SQLite 仍有未合并的写入记录")
        for parent, digest in job["parents"].items():
            if parent not in parents:
                issues.append("上游缺失 " + parent)
            elif digest != parents[parent]:
                issues.append("上游清单已改变 " + parent)
        for role, record in job.get("checkpoints", {}).items():
            if stored.get(record["file"], {}).get("sha256") != record["sha256"] and state == "complete":
                issues.append("检查点登记不一致 " + role)

        cfg = job["config"]
        recipe = recipe_for(job, jobs, recipes)
        src = job.get("source")
        provenance = dict(recipe=recipe)
        if src:
            provenance.update(commit=src.get("commit"), source=src["core"])
            provenance["snapshotMatches"] = all(snapshot_sha(record["source"]["core"]) == record["source"]["archive"]
                                                for record in [job, *job.get("resumed", [])])
            if not provenance["snapshotMatches"]:
                issues.append("源码快照缺失或摘要不一致")
            if state == "paused":
                runtime = runtime or ws.environment()
                provenance.update(runtimeMatches=src.get("runtime") == runtime,
                                  requiredMatches=src.get("required") == required(job["task"]),
                                  resumableTask=job["task"] in RESUMABLE)
        if state not in ("complete", "archived"):
            level = "未完成"
        elif not src or "imported" in job:
            level = "仅可追溯"
        elif recipe:
            level = "训练配方匹配"
        else:
            level = "已记录配置"
        row = dict(id=key, title=job["title"], task=job["task"], status=state, parents=list(job["parents"]),
                   roles=ws.reference_roles(job), usedBy=children[key], bundledBy=used[key],
                   history=history_entry(job, history), provenance=provenance, issues=issues,
                   bytes=sum(sizes.values()), files=sizes, registeredBytes=sum(f["size"] for f in stored.values()))
        row["partitions"] = {k: cfg[k] for k in ("dataset", "split", "exclude", "holdout", "siblingReference") if k in cfg}
        if job["task"] == "prepare" and state == "complete":
            try:
                row["partitions"].update(ws.partitions(job))
            except (OSError, KeyError, ValueError, TypeError):
                issues.append("无法读取分区摘要")
        if job["task"] == "export" and state in ("complete", "archived"):
            row.update(checkpoint=cfg.get("checkpoint"), role=cfg.get("role"), sha256=model_sha(job))
            owner = jobs.get(row["checkpoint"], {})
            checkpoint = owner.get("checkpoints", {}).get(row["role"])
            if checkpoint:
                row["epoch"] = checkpoint["epoch"]
                if checkpoint["sha256"] != cfg.get("weights"):
                    issues.append("模型与选中权重不匹配")
            elif not any(f["sha256"] == cfg.get("weights") for f in owner.get("files", {}).values()):
                issues.append("未找到模型来源权重")
            if key in history and history[key].get("sha256") != row["sha256"]:
                issues.append("归档登记的模型摘要不同")
            if key in builtin and builtin[key].get("sha256") != row["sha256"]:
                issues.append("随包模型登记的摘要不同")
        provenance["level"] = "需复核" if issues else level
        yield row


def summary(rows):
    return dict(count=len(rows), status=dict(Counter(r["status"] for r in rows)),
                bytes=sum(r["bytes"] for r in rows), registeredBytes=sum(r["registeredBytes"] for r in rows),
                bundledDependencies=sum(bool(r["bundledBy"]) for r in rows),
                historicalModels=sum(bool(r["history"]) for r in rows), issues=sum(bool(r["issues"]) for r in rows))
