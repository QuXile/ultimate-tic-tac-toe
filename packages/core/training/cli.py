"""User entry point. Jobs store their resolved parameters, never live references to recipes."""
import argparse
import json
import os
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path

from workspace import (HERE, PROJECT, ROOT, RULES, STATE, allocate, ascend, begin, check,
                       check_layout, finish, folder, index, manifest, now, provenance, read, reference_roles, scan, write)

TASKS = {
    "collect": ("games", "teacher", "采集分层教师棋谱"),
    "prepare": ("datasets", "sampled", "整理教师棋谱"),
    "played": ("labels", "played", "按局面汇总实着"),
    "match": ("evaluations", "teacher-match", "教师搜索换边对战"),
    "web-duel": ("evaluations", "web-duel", "网页引擎换边对战"),
    "forecast": ("evaluations", "forecast", "网页引擎胜和负预测"),
    "calibrate": ("evaluations", "mcts-calibration", "拟合快速模拟校准系数"),
    "solve": ("labels", "solved", "精确残局求解"),
    "successors": ("labels", "successors", "从逐着证明提取落子后的价值标签"),
    "label": ("labels", "search", "生成搜索策略"),
    "train": ("runs", "supervised", "训练网络"),
    "evaluate": ("evaluations", "accuracy", "评测预测与落子"),
    "benchmark": ("evaluations", "speed", "测量批量推理"),
    "export": ("models", "candidate", "导出并校准模型"),
    "parity": ("evaluations", "parity", "核对网页与房间推理"),
    "selfplay": ("games", "selfplay", "神经网络自弈"),
    "mix": ("datasets", "selfplay", "整理自弈棋谱"),
    "openings": ("evaluations", "openings", "独立换边起点"),
    "duel": ("evaluations", "arena", "换边对战"),
}
RESUMABLE = {"collect", "selfplay", "duel", "train", "label", "solve"}


def node(file, *args):
    cmd = ["node", "--max-old-space-size=8192", "--disable-warning=ExperimentalWarning", HERE / file, *map(str, args)]
    code = subprocess.call(cmd)
    if code == 75:
        raise InterruptedError
    if code:
        raise RuntimeError(f"{file} 退出，返回码 {code}")


def resolve(key):
    if "/" in key:
        folder(key)
        return key
    found = [m["id"] for m in scan() if m["id"].endswith("/" + key)]
    if len(found) != 1:
        raise ValueError(f"{key} 未找到或有同名项目，请填完整编号")
    return found[0]


def check_task(rule, task):
    if rule not in RULES:
        raise ValueError(f"请选择规则 {', '.join(RULES)}")
    if rule == "cross-lines" and task not in ("collect", "prepare", "played", "solve", "train", "evaluate", "benchmark",
                                                "openings", "duel", "selfplay", "mix", "match", "export", "parity", "web-duel"):
        raise ValueError(f"宫间连线暂未接入 {task}")


def run(job):
    task, cfg = job["task"], job["config"]
    path = folder(job["id"])
    rule = job["id"].split("/")[0]
    check_task(rule, task)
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
    if task in ("selfplay", "duel", "mix", "openings"):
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
            snapshot = provenance(job["task"])
            if job["source"]["required"] != snapshot["required"]:
                raise ValueError("训练或引擎源码已改变，恢复原版本或新建实验")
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
    task = args.action
    kind, base, title = TASKS[task]
    if args.rule and args.key and args.rule != args.key:
        raise ValueError("参数中的规则不一致")
    rule = args.key or args.rule
    check_task(rule, task)
    recipe = args.recipe or base
    path = Path(recipe) if recipe.endswith(".json") else HERE / "recipes" / rule / (recipe + ".json")
    cfg = read(path) if path.is_file() else {}
    if (args.recipe or task == "train") and not cfg:
        raise ValueError(f"找不到训练方案 {path}")
    if cfg.pop("task", task) != task:
        raise ValueError("方案与任务不匹配")
    title = cfg.pop("title", title)
    title = args.title or title
    defaults = {
        "collect": dict(seed=712000000, games=100000),
        "prepare": dict(source=f"{rule}/games/teacher-001", sampling="sampled"),
        "played": dict(dataset=f"{rule}/datasets/sampled-001"),
    }
    if task in ("openings", "duel", "mix", "selfplay", "solve", "successors", "label", "evaluate", "export", "benchmark", "calibrate", "forecast"):
        defaults[task] = dict(dataset=f"{rule}/datasets/sampled-001")
    if rule == "cross-lines":
        if task == "prepare":
            defaults[task].update(sampling="dense", exclude=["cross-lines/evaluations/holdout-001"])
        elif task in ("played", "solve", "evaluate", "benchmark", "openings", "duel", "selfplay", "mix", "export"):
            defaults[task].update(dataset="cross-lines/datasets/dense-002")
    if task == "match":
        defaults[task] = dict(games=60, start=0, seed=1843001, first=dict(engine=0, depth=10), second=dict(engine=1, iterations=65536))
    if task == "forecast":
        defaults[task].update(model="mcts", split="val", preset=False, calibration=True)
    if task == "web-duel":
        defaults[task] = dict(opponent="mcts", ms=120, games=30, start=0, seed=1843001)
    if task in ("export", "evaluate", "benchmark"):
        defaults[task].update(device="cuda", role="best")
        if task == "evaluate":
            defaults[task]["split"] = "test"
        if task == "benchmark":
            defaults[task]["sizes"] = [1, 32, 128, 512]
        else:
            defaults[task].update(calibration="draw" if rule == "local-lines" else "temperature")
    if task == "label":
        defaults[task].update(model="mcts", visits=200000, per_stage=12500, seed=627301, extra=500000, role="best")
    if task == "solve":
        defaults[task].update(split="train", low=49 if rule != "standard" else 0, high=80, remaining=14, min_remaining=1,
                              cap=200000, samples=0, extra=0, seed=713311, workers=min(12, os.cpu_count() or 1))
    if task == "openings":
        defaults[task].update(seed=627881, count=1024)
    if task in ("selfplay", "duel"):
        defaults[task].update(device="cuda", games=32, batch=128, seed=1843001, visits=128, cpuct=1.5, reuse=True,
                              tactics=True, role="best")
        if task == "selfplay":
            defaults[task].update(noise=.25, temperature=1., until=12)
        else:
            defaults[task].update(start=0, depth=9, iterations=100000, opponent="mcts",
                                  opp_visits=128, opp_cpuct=1.5, opp_reuse=True, opponentRole="best")
    optional = {
        "collect": "budget minimaxChance" if rule == "cross-lines" else "budget",
        "prepare": "split exclude",
        "calibrate": "workers",
        "forecast": "limits workers",
        "match": "openings workers",
        "web-duel": "openings workers model level",
        "solve": "exclude solved",
        "successors": "exclude solved",
        "train": ("arch width depth heads dataset played seed batch epochs patience rates weight valueWeight "
                  "selectionValue amp capture emaDecay parent role teachers distill solved branches saveDrawWeight "
                  "optimalWeight search target mix mixValue mixPolicy successors successorSamples successorWeight siblingWeight siblingReference"),
        "evaluate": "model compare holdout solved children webVisits workers",
        "benchmark": "model",
        "parity": "model",
        "export": "model identifier label description",
        "selfplay": "model policy value exclude",
        "duel": "model policy value openings",
        "mix": "batches exclude",
        "openings": "exclude plies balanced",
    }
    explicit = set(cfg)
    cfg = {**defaults.get(task, {}), **cfg}
    for item in args.set:
        key, value = item.split("=", 1)
        explicit.add(key)
        try:
            cfg[key] = json.loads(value)
        except json.JSONDecodeError:
            cfg[key] = value
    unknown = set(cfg) - defaults.get(task, {}).keys() - set(optional.get(task, "").split()) - {"name"}
    if unknown:
        raise ValueError(f"{task} 不支持参数 {', '.join(sorted(unknown))}")
    if task == "collect":
        games = cfg["games"]
        if type(games) is not int or games <= 0 or games % 1000:
            raise ValueError("分层总局数须为 1000 的正整数倍")
        if rule == "cross-lines":
            pilot = games < 100000
            if pilot:
                base = "pilot"
            if "seed" not in explicit:
                cfg["seed"] = 821000000 if pilot else 822000000
            chance = cfg.get("minimaxChance", 0)
            if type(chance) not in (int, float) or not 0 <= chance <= 1:
                raise ValueError("minimaxChance 应在 0 到 1 之间")
        if type(cfg["seed"]) is not int or not 0 <= cfg["seed"] < 2**32 - games:
            raise ValueError("无效采样种子")
        if "budget" in cfg and not isinstance(cfg["budget"], dict):
            raise ValueError("budget 需要 JSON 对象，包含 depth、iterations、after、late")
    if task == "web-duel" and "level" in cfg:
        if "ms" in explicit:
            raise ValueError("网页换边对战请选择固定档位 level 或每手限时 ms")
        cfg.pop("ms")
    if task in ("evaluate", "forecast") and cfg["split"] not in ("val", "test"):
        raise ValueError("评测分区应为 val 或 test")
    if task == "calibrate":
        cfg.update(model="mcts", split="cal", preset=False, calibration=False, limits=[1000, 10000, 100000])
    if task == "forecast":
        cfg.setdefault("limits", [10000] if cfg["model"] == "mcts" else [1])
        if cfg["model"] != "mcts":
            cfg.pop("calibration")
    if task == "evaluate" and ("webVisits" in cfg or "workers" in cfg):
        visits = cfg.get("webVisits")
        if (rule != "standard" or not isinstance(visits, list) or not visits
                or any(type(n) is not int or n != 0 and not 4 <= n <= 16384 for n in visits)
                or len(set(visits)) != len(visits)):
            raise ValueError("webVisits 需要标准规则，访问量为 0 或 4 至 16384，不能重复")
        if not cfg.setdefault("children", True):
            raise ValueError("网页逐着复查需要 children")
        cfg.setdefault("workers", 2)
        if type(cfg["workers"]) is not int or cfg["workers"] < 1:
            raise ValueError("workers 需要正整数")
    if task == "evaluate" and "children" in cfg:
        if type(cfg["children"]) is not bool or cfg["children"] and (
            not cfg.get("solved") or cfg["split"] not in ("val", "test") or cfg.get("holdout")
        ):
            raise ValueError("children 只对 val 或 test 的 solved 逐着标签进行落子后评估")
    if cfg.get("holdout") and cfg["split"] != "test":
        raise ValueError("外部检验集只可用于 test，验证阶段请去掉 holdout")
    if task == "openings" and not (isinstance(cfg["count"], int) and cfg["count"] > 0):
        raise ValueError("起点数需要正整数")
    if task == "openings" and type(cfg.get("balanced", False)) is not bool:
        raise ValueError("balanced 需要 true 或 false")
    if task == "mix" and not cfg.get("batches"):
        raise ValueError("请用 batches 指定自弈批次")
    if task == "played":
        data = manifest(resolve(cfg["dataset"]))
        cfg["source"] = data["config"]["source"]
    if task == "successors" and (rule != "standard" or not cfg.get("solved")):
        raise ValueError("successors 需要标准规则及逐着求解标签 solved")
    if task == "train":
        if "successorSamples" in cfg or "successorWeight" in cfg or "successors" in cfg:
            samples, weight = cfg.get("successorSamples", 1), cfg.get("successorWeight", 1)
            if (not cfg.get("successors") or cfg.get("mix") or type(samples) is not int or samples < 1 or
                    type(weight) not in (int, float) or not 0 < weight < float("inf")):
                raise ValueError("successors 需要独立的价值标签、正整数采样量和正权重，不能与自弈分布混用")
        if "siblingWeight" in cfg:
            samples, weight, batch = cfg.get("successorSamples"), cfg["siblingWeight"], cfg["batch"]
            if (not cfg.get("successors") or not samples or samples % 2 or type(batch) is not int or
                    batch <= 0 or batch % 2 or type(weight) not in (int, float) or not 0 <= weight < float("inf")):
                raise ValueError("siblingWeight 需要 successors、偶数 successorSamples 和批大小，以及非负权重")
        if "siblingReference" in cfg and ("siblingWeight" not in cfg or
                not isinstance(cfg["siblingReference"], str) or not cfg["siblingReference"]):
            raise ValueError("siblingReference 需要训练实验编号和 siblingWeight")
        decay = cfg.get("emaDecay", 0)
        if type(decay) not in (int, float) or not 0 <= decay < 1:
            raise ValueError("emaDecay 须大于等于 0 且小于 1，0 表示关闭")
        if bool(cfg.get("teachers")) != bool(cfg.get("distill")) or not 0 <= cfg.get("distill", 0) <= 1:
            raise ValueError("蒸馏请同时指定 teachers 和 0 到 1 之间的 distill")
        for option, source in (("mixPolicy", "mix"), ("mixValue", "mix"), ("saveDrawWeight", "solved"),
                               ("optimalWeight", "solved")):
            if option in cfg and (not cfg.get(source) or type(cfg[option]) not in (int, float)
                                  or not 0 <= cfg[option] < float("inf")):
                raise ValueError(f"{option} 需要 {source} 数据和非负权重")
        if cfg["heads"] == "value":
            if cfg.get("solved") or cfg.get("search") or cfg.get("mix"):
                raise ValueError("逐着求解、重搜与自弈分布需要双头训练")
            if cfg["arch"] != "graph-v1":
                raise ValueError("纯价值训练请指定 --set arch=graph-v1")
            cfg.pop("played", None)
            if isinstance(cfg["rates"], list) and len(cfg["rates"]) > 1:
                cfg["rates"] = cfg["rates"][-1:]
        if cfg["heads"] == "dual" and not cfg.get("played"):
            raise ValueError("双头训练需要实着标签 played")
    if task == "prepare":
        if rule == "cross-lines" and "cross-lines/evaluations/holdout-001" not in cfg.get("exclude", []):
            raise ValueError("宫间分区需要隔离已登记的教师复核起点")
        base = cfg["sampling"]
        if base not in ("sampled", "dense"):
            raise ValueError("采样方式须为 sampled 或 dense")
    parents = []
    for field in ("dataset", "source", "split", "parent", "model", "opponent", "policy", "value", "openings",
                  "played", "search", "mix", "holdout", "successors", "siblingReference"):
        if field == "split" and task != "prepare":
            continue
        if (key := cfg.get(field)) and isinstance(key, str) and key not in ("mcts", "minimax", "random"):
            cfg[field] = resolve(key)
            parents.append(cfg[field])
    for field in ("solved", "teachers", "batches", "exclude", "compare"):
        if field in cfg:
            if not isinstance(cfg[field], list):
                raise ValueError(f"{field} 需要 JSON 数组")
            cfg[field] = [resolve(k) for k in cfg[field]]
            parents.extend(cfg[field])
    if task in ("train", "successors") and any(read(folder(k) / "config.json").get("split") != "train" for k in cfg.get("solved", [])):
        raise ValueError("训练只能使用 train 分区的求解结果")
    if task == "solve" and cfg.get("solved"):
        for key in cfg["solved"]:
            source = manifest(key)
            prev = source["config"]
            if (source["task"] != "solve" or cfg["extra"] or prev.get("extra")
                    or prev["dataset"] != cfg["dataset"] or prev["split"] != cfg["split"]):
                raise ValueError("补算只接受同一数据集、同一分区的直接求解标签")
    if task == "train" and cfg.get("successors"):
        if ref := cfg.get("siblingReference"):
            training = manifest(ref)
            if training["task"] != "train" or training["config"]["dataset"] != cfg["dataset"]:
                raise ValueError("难例筛选需要来自同一数据集的训练实验")
        source = manifest(cfg["successors"])
        if source["task"] != "successors" or source["config"]["dataset"] != cfg["dataset"]:
            raise ValueError("子局面标签与训练集不匹配")
        for key in cfg.get("solved", []):
            if read(folder(key) / "config.json").get("extra") and key not in source["config"].get("exclude", []):
                raise ValueError("子局面标签需先排除混用的扩展分支")
    if task == "match" and not cfg.get("openings"):
        raise ValueError("教师对战需要 openings")
    if cfg.get("dataset") and manifest(cfg["dataset"])["task"] != "prepare":
        raise ValueError("dataset 需要指向经过分区的基础数据，不能使用留出集或自弈集")
    if task in ("prepare", "played") and manifest(cfg["source"])["task"] != "collect":
        raise ValueError("只接受已校验的教师对局")
    if task in ("evaluate", "export", "benchmark", "parity") and not cfg.get("model"):
        raise ValueError("请用 --set model=编号 指定实验或模型")
    if task in ("parity", "forecast", "web-duel"):
        engines = {"forecast": ("mcts",), "web-duel": ("mcts", "minimax")}.get(task, ())
        for key in ("model", "opponent"):
            if key in cfg and cfg[key] not in engines and manifest(cfg[key])["task"] != "export":
                raise ValueError(f"{key} 需要已导出的模型")
    # 导出模型固定了轮次和校准。只有直接引用实验时才应用默认选项。
    for field, role in (("parent" if task == "train" else "model", "role"), ("opponent", "opponentRole")):
        ref = cfg.get(field)
        if not ref or role not in cfg and field != "parent":
            continue
        if ref in ("mcts", "minimax", "random"):
            cfg.pop(role, None)
            continue
        if field == "model" and ("policy" in cfg or "value" in cfg):
            continue
        asset = manifest(ref)
        if asset["task"] == "export":
            fixed = asset["config"]["role"]
            if role in explicit and cfg[role] != fixed:
                raise ValueError(f"{ref} 绑定 {fixed} 轮次，另选轮次请指定训练实验")
            cfg[role] = fixed
    if task == "evaluate" and cfg.get("webVisits") and any(
            manifest(k)["task"] != "export" for k in [cfg["model"], *cfg.get("compare", [])]):
        raise ValueError("网页逐着复查需要已导出的模型")
    if task == "evaluate" and all(manifest(k)["task"] == "export" for k in [cfg["model"], *cfg.get("compare", [])]):
        if "calibration" in explicit:
            raise ValueError("导出模型已绑定校准。重新校准请指定训练实验")
        cfg.pop("calibration")
    if task == "export" and manifest(cfg["model"])["task"] != "train":
        raise ValueError("导出需要指定训练实验")
    if task in ("duel", "selfplay") and cfg.get("model") in ("mcts", "minimax", "random"):
        raise ValueError("GPU 对战的第一方需要模型，传统算法对战请用 match")
    if task in ("duel", "web-duel", "selfplay") and (not cfg.get("model") or (task != "selfplay" and not cfg.get("openings"))):
        raise ValueError("自弈需要 model，对战还需 openings")
    first = task == "openings" and cfg.get("plies") and set(cfg["plies"]) <= {0, 1}
    if first:
        if cfg.get("exclude"):
            raise ValueError("首步诊断覆盖所有对称类，不能排除指定开局")
        cfg.pop("seed")
        if not args.title:
            title = "空盘与首步诊断，不作独立检验"
    elif task in ("selfplay", "mix", "solve", "successors", "openings"):
        held = list(manifest(cfg["dataset"])["config"].get("exclude", []))
        for batch in cfg.get("batches", []):
            game = manifest(batch)
            if game["task"] != "selfplay":
                raise ValueError("batches 只能包含自弈批次")
            held.extend(game["config"].get("exclude", []))
        if held:
            cfg["exclude"] = list(dict.fromkeys([*held, *cfg.get("exclude", [])]))
            parents.extend(held)
    base = cfg.pop("name", base)
    name = args.name or base
    key = f"{rule}/{kind}/{args.id}" if args.id else allocate(rule, kind, name)
    begin(key, task, title, parents, cfg)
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
    parser.add_argument("action", choices=[*TASKS, "info", "trace", "list", "index", "verify", "status",
                                           "resume", "pause", "games", "promote", "replay", "_run"])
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
    args = parser.parse_args()
    action = args.action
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
    if action in ("list", "status", "verify"):
        if action == "verify" and not (key or args.rule or args.kind):
            check_layout()
        jobs = [manifest(key)] if key else [m for m in scan() if (not args.rule or m["id"].startswith(args.rule + "/"))
                                           and (not args.kind or m["id"].split("/")[-2] == args.kind)]
        for m in jobs:
            if action == "verify":
                check(m["id"], not args.quick)
            elif action == "list":
                print(m["id"], STATE[m["status"]], m["title"])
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
    main()
