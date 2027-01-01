"""User entry point. Jobs store their resolved parameters, never live references to recipes."""
import argparse
import json
import os
import subprocess
import sys
from contextlib import contextmanager
from planning import build_plan, resolve
from validation import validate_search
from task_specs import TASKS, RESUMABLE, capabilities, check_task
from workspace import (HERE, PROJECT, ROOT, RULES, STATE, allocate, ascend, begin, check,
                       check_layout, finish, folder, index, manifest, now, provenance, read, reference_roles, scan, write)


def node(file, *args):
    cmd = ["node", "--max-old-space-size=8192", "--disable-warning=ExperimentalWarning", HERE / file, *map(str, args)]
    code = subprocess.call(cmd)
    if code == 75:
        raise InterruptedError
    if code:
        raise RuntimeError(f"{file} 退出，返回码 {code}")


def run(job):
    task, cfg = job["task"], job["config"]
    path = folder(job["id"])
    rule = job["id"].split("/")[0]
    check_task(rule, task)
    # 恢复任务也要核对原生输入的范围，尤其是单字节分支数。
    validate_search(task, cfg)
    if task == "collect":
        node("games.mjs", "run", path, rule)
        plan = read(path / "collection.json")
        return {"games": cfg["games"], **{k: plan[k] for k in (
            "rule", "backend", "engine", "seed", "goals", "budget", "minimaxChance")}}
    if task == "prepare":
        args = [folder(cfg["source"]), path, cfg["sampling"]]
        args.append(folder(cfg["split"]) if cfg.get("split") else "")
        args.extend(folder(k) for k in cfg.get("exclude", []))
        node("prepare.mjs", *args)
        m = read(path / "dataset.json")
        return {"positions": m["stats"]["train"]["positions"], "digest": m["digest"]}
    if task == "played":
        node("policy-labels.mjs", folder(cfg["source"]), folder(cfg["dataset"]), path)
        return read(path / "labels.json")
    if task in ("openings", "mix"):
        node("prepare-selfplay.mjs", path, ROOT)
        if task == "openings":
            return {"count": len(read(path / "openings.json"))}
        result = read(path / "meta.json")
        return dict(positions=result["n"], digest=result["digest"], totals=result["totals"])
    if task == "parity":
        node(PROJECT / "apps/web/bench/models.mjs", folder(cfg["model"]), path)
        report = read(path / "report.json")
        return {k:report[k]["parity"] for k in ("room", "browser")}
    if task in ("forecast", "calibrate"):
        node(PROJECT / "apps/web/bench/forecast.mjs", path, ROOT)
        rows = read(path / "report.json")["results"]
        if task == "calibrate":
            from calibrate import fit
            return fit(rule, rows)
        return [{k: v for k, v in r.items() if k != "predictions"} for r in rows]
    if task in ("web-duel", "match"):
        node(PROJECT / "apps/web/bench/model-duel.mjs" if task == "web-duel" else "match.mjs", path, ROOT)
        result = read(path / "report.json")
        return {k:v for k,v in result.items() if k != "rows"}
    if task == "train":
        from train import train
        return train(job)
    if task in ("export", "evaluate", "benchmark"):
        from evaluate import measure
        return measure(job, node)
    if task in ("selfplay", "duel"):
        from selfplay import play
        return play(job)
    if task == "label":
        from label import search
        return search(job)
    if task == "successors":
        from successors import derive
        return derive(job)
    if task == "solve":
        from solve import solve
        return solve(job)
    raise ValueError(task)


@contextmanager
def lock(key):
    path = ROOT / "tmp" / (key.replace("/", "_") + ".lock")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as f:
        try:
            if os.name == "nt":
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as e:
            raise ValueError("任务仍在运行") from e
        yield


def execute(key, resume=False):
    with lock(key):
        job = check(key)
        if job["status"] in ("complete", "archived") or "imported" in job:
            raise ValueError("已完成或存档的任务不能覆盖，请新建实验")
        if not resume and job["status"] != "queued":
            raise ValueError("继续任务请使用 resume")
        if resume:
            if job["task"] not in RESUMABLE:
                raise ValueError("该任务不支持恢复，请重新执行")
            for p in job["parents"]:
                check(p)
            snapshot = provenance(job["task"], expected=job["source"]["required"])
            if snapshot["runtime"] != job["source"].get("runtime"):
                print("运行环境与首次执行不同，本次环境将记录在恢复清单中。")
            (folder(key) / "pause").unlink(missing_ok=True)
            job.setdefault("resumed", []).append(dict(time=now(), source=snapshot))
        job.update(status="running", pid=os.getpid())
        write(folder(key) / "manifest.json", job)
        try:
            result = run(job)
        except (KeyboardInterrupt, InterruptedError):
            finish(job, {}, "paused")
            print("已暂停", key)
        except BaseException as e:
            finish(job, {"error": str(e)[:800]}, "failed")
            raise
        else:
            finish(job, result)
            print("完成", key, json.dumps(result, ensure_ascii=False)[:500])


def start(key, background=False, resume=False):
    print("任务", key, flush=True)
    if not background:
        return execute(key, resume)
    log = ROOT / "tmp" / (key.replace("/", "_") + ".log")
    log.parent.mkdir(exist_ok=True)
    with log.open("ab") as f:
        proc = subprocess.Popen([sys.executable, "-B", "-u", __file__, "resume" if resume else "_run", key],
                                stdin=subprocess.DEVNULL, stdout=f, stderr=f,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), start_new_session=True)
    print("PID", proc.pid, "日志", log)


def settings(args):
    plan = build_plan(args)
    if getattr(args, "dry_run", False):
        print(json.dumps(plan, ensure_ascii=False, indent=2))
        return
    rule, kind = plan["rule"], plan["output"]
    key = f"{rule}/{kind}/{args.id}" if args.id else allocate(rule, kind, plan["name"])
    begin(key, plan)
    start(key, args.background)


def status(m):
    key = m["id"]
    print(key, STATE[m["status"]], m["title"])
    path = folder(key)
    if m["status"] in ("queued", "running"):
        try:
            with lock(key):
                if manifest(key)["status"] == "running":
                    print("未发现运行进程，可尝试 resume。")
        except ValueError:
            pass
    if m["task"] == "collect" and (path / "games.sqlite").exists():
        node("games.mjs", "status", path, key.split("/")[0])
    elif m["status"] != "complete" and (path / "progress.json").exists():
        print(json.dumps(read(path / "progress.json"), ensure_ascii=False))
    elif m.get("result"):
        print(json.dumps(m["result"], ensure_ascii=False)[:500])


def main():
    parser = argparse.ArgumentParser(description="终极井字棋 · 规则专用网络与研究资产")
    parser.add_argument("action", choices=[*TASKS, "info", "trace", "list", "index", "verify", "status", "tasks",
                                           "plan", "audit", "report", "resume", "pause", "games", "promote", "replay", "_run"])
    parser.add_argument("key", nargs="?")
    parser.add_argument("target", nargs="?")
    parser.add_argument("--rule", choices=RULES)
    parser.add_argument("--kind")
    parser.add_argument("--id")
    parser.add_argument("--name")
    parser.add_argument("--title")
    parser.add_argument("--recipe")
    parser.add_argument("--set", action="append", default=[], metavar="KEY=VALUE")
    parser.add_argument("--background", action="store_true")
    parser.add_argument("--quick", action="store_true")
    parser.add_argument("--dry-run", action="store_true", help="只解析新任务，不分配编号或写入")
    parser.add_argument("--all", action="store_true", help="列出历史模型")
    parser.add_argument("--json", action="store_true", help="输出机器可读的 JSON")
    parser.add_argument("--output", help="将 audit 或 report 写入训练库以外的新 JSON 文件")
    args = parser.parse_args()
    action = args.action
    if args.target and action not in ("plan", "games"):
        parser.error(f"{action} 不接受额外的参数 {args.target}")
    if args.all and action != "list":
        parser.error("--all 仅适用于 list")
    if args.quick and action != "verify":
        parser.error("--quick 仅适用于 verify")
    if args.json and action not in ("plan", "tasks", "list", "audit", "report", "info") and not args.dry_run:
        parser.error("只查看任务参数请使用 plan 任务 规则 或 --dry-run")
    if args.output and action not in ("audit", "report"):
        parser.error("--output 仅适用于 audit 和 report")
    if action == "tasks":
        rows = list(capabilities(args.rule))
        if args.json:
            print(json.dumps(rows, ensure_ascii=False, indent=2))
        else:
            for row in rows:
                print(row["task"], row["title"], "→", row["output"], "·", "、".join(row["rules"]),
                      "· 必需", " ".join(row["required"]) or "无")
        return
    if action == "plan":
        if args.key not in TASKS:
            parser.error("plan 后请指定任务和规则，例如 plan train standard")
        args.action, args.key, args.dry_run = args.key, args.target, True
        return settings(args)
    if args.dry_run and action not in TASKS:
        parser.error("--dry-run 仅适用于新任务，请使用 plan 任务 规则")
    if action in TASKS:
        return settings(args)
    if action == "index":
        print(len(index()), "项", ROOT / "INDEX.md")
        return
    if action == "games":
        cmd = args.key or "status"
        rule = args.rule or "standard"
        if cmd in ("start", "run") and not args.target:
            args.action, args.key = "collect", rule
            args.background = cmd == "start" or args.background
            return settings(args)
        key = resolve(args.target or f"{rule}/games/{args.id or 'teacher-001'}")
        batch = manifest(key)
        if batch["task"] != "collect" or args.rule and not key.startswith(args.rule + "/"):
            raise ValueError("请选择对应规则的教师采集任务")
        if cmd == "status":
            return status(batch)
        if cmd == "verify":
            return node("games.mjs", cmd, folder(key), key.split("/")[0])
        if cmd not in ("pause", "resume", "run"):
            raise ValueError(cmd)
        action, args.key = "resume" if cmd == "run" else cmd, key
    key = resolve(args.key) if args.key else None
    if action in ("audit", "report"):
        from reports import display
        return display(action, key, args.rule, args.kind, args.json, args.output)
    if action in ("list", "status", "verify"):
        if action == "verify" and not (key or args.rule or args.kind):
            check_layout()
        jobs = [manifest(key)] if key else [m for m in scan() if (not args.rule or m["id"].startswith(args.rule + "/"))
                                           and (not args.kind or m["id"].split("/")[-2] == args.kind)]
        history = {}
        if action == "list":
            from asset_review import archived_models, history_entry
            records = archived_models()
            history = {m["id"]: entry for m in jobs if (entry := history_entry(m, records))}
            if not key and not args.all:
                jobs = [m for m in jobs if m["id"] not in history]
            if args.json:
                rows = [dict(id=m["id"], status=m["status"], title=m["title"], history=history.get(m["id"])) for m in jobs]
                print(json.dumps(rows, ensure_ascii=False, indent=2))
                return
        for m in jobs:
            if action == "verify":
                check(m["id"], not args.quick)
            elif action == "list":
                record = history.get(m["id"])
                print(m["id"], STATE[m["status"]], m["title"] + (" · 历史 · " + record["reason"] if record else ""))
            elif key or m["status"] not in ("complete", "archived"):
                status(m)
        print(len(jobs), "项已核对" if action == "verify" else "项")
        return
    if not key:
        parser.error("请提供资产编号")
    if action == "replay":
        m = check(key)
        if m["status"] != "complete":
            raise ValueError("仅可重放已完成的任务")
        if m["task"] == "collect":
            return node("games.mjs", "verify", folder(key), key.split("/")[0])
        if m["task"] in ("match", "web-duel", "holdout"):
            return node("check-selfplay.mjs", "--report", folder(key), ROOT)
        if m["task"] in ("selfplay", "duel") and "audit.json" in m.get("files", {}):
            return node("check-selfplay.mjs", "--verify", folder(key))
        raise ValueError("请选择已完成的教师棋谱、自弈批次、留出棋谱或换边对战")
    if action == "_run":
        return execute(key)
    if action == "resume":
        return start(key, args.background, True)
    if action == "pause":
        m = manifest(key)
        if m["status"] not in ("queued", "running") or m["task"] not in RESUMABLE:
            raise ValueError("该任务当前无法暂停")
        (folder(key) / "pause").touch()
        print("已请求暂停，等待安全保存", key)
    if action == "info":
        m = manifest(key)
        m["usedBy"] = [job["id"] for job in scan() if key in job["parents"]]
        print(json.dumps(m, ensure_ascii=False, indent=2))
    if action == "trace":
        for k in ascend(key):
            m = manifest(k)
            roles = reference_roles(m)
            sources = [f"{p}（{roles[p]}）" if p in roles else p for p in m["parents"]]
            print(k, m["title"], "← " + "、".join(sources) if sources else "")
    if action == "promote":
        from export import promote
        promote(key)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, FileNotFoundError, FileExistsError) as error:
        raise SystemExit(str(error)) from None
