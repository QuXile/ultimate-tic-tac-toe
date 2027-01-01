"""Read published measurements only. Partial runs never contribute results."""
import json
from pathlib import Path

import workspace as ws
from asset_review import audit, model_sha, summary
from planning import opening_diagnostic

PAIRS = ("duel", "web-duel", "match")
LABELS = {"duel": "同起点换边", "web-duel": "网页换边", "match": "教师换边",
          "evaluate": "直接预测", "forecast": "胜率预测", "parity": "线程对照", "export": "模型对照",
          "solve": "精确证明", "calibrate": "校准", "benchmark": "推理测速"}
BUDGET = ("games", "ms", "level", "visits", "opp_visits", "reuse", "opp_reuse", "cpuct", "opp_cpuct",
          "iterations", "depth", "first", "second", "limits", "webVisits", "cap", "remaining", "min_remaining")


def fields(data, keys):
    return {key: data[key] for key in keys if key in data}


def attachment(job, name):
    if job and name in job.get("files", {}):
        path = ws.folder(job["id"]) / name
        if path.is_file():
            return ws.read(path)
    return {}


def parity(job, jobs):
    detail = attachment(job, "report.json")
    evidence = dict(id=job["id"], status=job["status"])
    if job["status"] != "complete":
        evidence["error"] = job.get("result", {}).get("error")
        return evidence
    evidence.update(fields(detail, ("sha256", "builtin")))
    model = job["config"]["model"]
    # Early candidate reports lack a digest. The immutable parent link still identifies the tested export.
    if model not in jobs or job["parents"].get(model) != ws.sha(ws.folder(model) / "manifest.json"):
        evidence["error"] = "线程对照的模型来源已变化或缺失"
        return evidence
    expected = model_sha(jobs[model])
    if not expected or evidence.get("sha256", expected) != expected:
        evidence["error"] = "线程对照的模型摘要与导出记录不符"
        return evidence
    for target in ("browser", "room"):
        info = detail.get(target, {})
        evidence[target] = dict(backend=info.get("backend"), parity=job.get("result", {}).get(target, info.get("parity")))
    return evidence


def model_checks(job, jobs):
    # Some imported models keep the original ONNX check and fixed cases with the run.
    source = jobs.get(job["config"].get("checkpoint"))
    metrics = attachment(job, "metrics.json") or attachment(source, "metrics.json")
    error = metrics.get("maxError", metrics.get("onnx_max_error", metrics.get("onnx_cpu", {}).get("maxError")))
    reference = job if "parity.json" in job.get("files", {}) else source or {}
    checks = [parity(test, jobs) for test in jobs.values() if test["task"] == "parity" and test["config"].get("model") == job["id"]]
    return dict(onnxMaxError=error, casesAsset=reference.get("id"),
                casesSha256=reference.get("files", {}).get("parity.json", {}).get("sha256"), threads=checks)


def pairing(job, result):
    if job["task"] == "duel":
        result = result.get("arena") or attachment(job, "audit.json").get("arena", {})
    data = fields(result, ("pairs", "wdl", "score", "ci95", "asX", "asO"))
    def counts(values):
        return isinstance(values, list) and len(values) == 3 and all(type(n) is int and n >= 0 for n in values)

    error = dict(error="未登记完整的同起点换边结果")
    wdl = data.get("wdl")
    if not counts(wdl):
        return error
    games = sum(wdl)
    if not games or games % 2 or games != job["config"].get("games", games):
        return error
    pairs = data.setdefault("pairs", games // 2)
    if type(pairs) is not int or pairs * 2 != games:
        return error
    # Teacher matches use bySide, neural matches use asX/asO.
    if "bySide" in result or "asX" in data or "asO" in data:
        sides = result.get("bySide", [data.get("asX"), data.get("asO")])
        if (not isinstance(sides, list) or len(sides) != 2 or
                not all(counts(row) and sum(row) == pairs for row in sides) or list(map(sum, zip(*sides))) != wdl):
            return error
        data["asX"], data["asO"] = sides
    return data


def selfplay_counts(job, jobs):
    # 计时覆盖重试和暂停前的搜索。只有完整覆盖输入批次时才报告每秒帧数。
    if job["task"] == "mix":
        meta = attachment(job, "meta.json")
        totals = meta.get("totals", {})
        counts = dict(recorded=totals.get("frames"), retained=totals.get("retained"), positions=meta.get("n"))
        keys = job["config"].get("batches", job["parents"])
        batches = [jobs[k] for k in keys if k in jobs and jobs[k]["task"] == "selfplay"]
    else:
        counts = dict(recorded=job["result"].get("frames"))
        batches = [job]
    seconds = searched = recorded = 0
    for batch in batches:
        file = ws.folder(batch["id"]) / "timing.jsonl"
        digest = batch["files"].get(file.name, {}).get("sha256")
        if batch["status"] != "complete" or not file.is_file() or ws.sha(file) != digest:
            return counts
        done = 0
        for line in file.read_text("utf8").splitlines():
            part = json.loads(line)
            if part["started_from"] != done or part["new_games"] + done != part["completed"]:
                return counts
            done = part["completed"]
            searched += part["moves"]
            seconds += part["seconds"]
        if done != batch["result"]["games"]:
            return counts
        recorded += batch["result"]["frames"]
    if seconds > 0 and recorded == counts["recorded"] and searched >= recorded:
        counts["searched"] = searched
        counts["perSecond"] = {k: v / seconds for k, v in counts.items() if v is not None}
        counts["generationSeconds"] = seconds
    return counts


def measurements(job, jobs):
    task, cfg = job["task"], job["config"]
    row = dict(id=job["id"], task=task, title=job["title"], status=job["status"], parents=list(job["parents"]),
               seed=cfg.get("seed"), budget=fields(cfg, BUDGET), methods=[LABELS.get(task, task)])
    row.update(fields(cfg, ("dataset", "split", "holdout", "openings", "start", "model", "opponent", "role",
                            "opponentRole", "checkpoint", "policy", "value", "compare", "solved", "calibration")))
    if "models" in job:
        row["models"] = job["models"]
    if "imported" in job:
        row["imported"] = True
    openings = jobs.get(cfg.get("openings"), {})
    if opening_diagnostic(openings.get("config", {})) or task == "openings" and opening_diagnostic(cfg):
        row["diagnostic"] = "首步诊断，不作独立留出检验"
    if task in PAIRS:
        row["comparison"] = ("限时" if "ms" in cfg else "档位" if "level" in cfg else
                             "等访问量" if cfg.get("opponent") not in ("mcts", "minimax", None)
                             and "visits" in cfg and cfg.get("opp_visits") == cfg["visits"] else "指定预算")
    result = job.get("result") or {}
    if job["status"] != "complete":
        row["error"] = result.get("error") if isinstance(result, dict) else None
        return row
    if task in PAIRS:
        row.update(pairing(job, result))
    elif task in ("mix", "selfplay"):
        row["frames"] = selfplay_counts(job, jobs)
    elif task == "evaluate":
        row["prediction"] = fields(result, ("value", "policy", "exact"))
        if "web" in result:
            row["search"] = result["web"]
            if any(n > 0 for n in cfg.get("webVisits", [])):
                row["methods"].append("引导搜索")
    elif task == "forecast":
        rows = result if isinstance(result, list) else []
        row["forecast"] = [dict(r, mode="模拟" if cfg.get("model") == "mcts" else
                                "直接预测" if r.get("visits") == 1 else "引导搜索") for r in rows]
    elif task == "solve":
        row["proof"] = fields(result, ("count", "solved", "nodes", "wdl", "critical", "seconds"))
    elif task == "parity":
        row["check"] = parity(job, jobs)
    elif task == "export":
        row["checks"] = model_checks(job, jobs)
    elif task in ("benchmark", "calibrate"):
        row["metrics"] = result
    return row


def readable(row):
    items = [row["id"], ws.STATE[row["status"]]]
    if "provenance" in row:
        p = row["provenance"]
        items.extend([p["level"], f'{row["bytes"]:,} B'])
        if row["history"]:
            items.append("历史 · " + row["history"]["reason"])
        if p.get("requiredMatches") is False:
            items.append("恢复前须还原源码，或以新编号重跑")
        items.extend(row["issues"])
    else:
        items.extend(row["methods"])
        if row.get("wdl"):
            items.append("胜和负 " + "/".join(map(str, row["wdl"])))
        for key in ("comparison", "diagnostic", "error"):
            if row.get(key):
                items.append(row[key])
    return " · ".join(items)


def display(action, key=None, rule=None, kind=None, as_json=False, output=None):
    if action == "audit" and not (key or rule or kind):
        ws.check_layout()
    jobs = {j["id"]: j for j in ws.scan()}
    if key and key not in jobs:
        raise ValueError(f"未找到 {key}")
    selected = [k for k in jobs if (not key or k == key) and (not rule or k.startswith(rule + "/"))
                and (not kind or k.split("/")[-2] == kind)]
    if action == "audit":
        rows = list(audit(jobs, selected))
        totals = summary(rows)
    else:
        rows = [measurements(jobs[k], jobs) for k in selected if key or jobs[k]["task"] in LABELS]
        totals = dict(count=len(rows), complete=sum(r["status"] == "complete" for r in rows))
    if as_json or output or key:
        text = json.dumps(dict(summary=totals, items=rows), ensure_ascii=False, indent=2, allow_nan=False)
        if output:
            path = Path(output).resolve()
            if path.is_relative_to(ws.ROOT) or path.is_relative_to((ws.PROJECT / "data").resolve()):
                raise ValueError("报告应另存到训练库之外")
            with path.open("x", encoding="utf-8") as file:
                file.write(text + "\n")
            print("已导出", path)
        else:
            print(text)
    else:
        for row in rows:
            print(readable(row))
        print(json.dumps(totals, ensure_ascii=False))
