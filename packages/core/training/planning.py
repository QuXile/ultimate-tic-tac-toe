"""Resolve immutable inputs without reserving an ID, writing a snapshot or starting a worker."""
import json
from pathlib import Path

from graph_spec import GRAPH
from validation import export_identifier, normalize
from task_specs import TEACHERS, check_task
from workspace import HERE, calibration_report, checkpoint_ref, folder, manifest, partitions, read, read_openings, reference_roles, scan


def resolve(key):
    if not isinstance(key, str) or not key:
        raise ValueError(f"资产编号无效 {key}")
    if "/" in key:
        folder(key)
        return key
    found = [m["id"] for m in scan() if m["id"].endswith("/" + key)]
    if len(found) != 1:
        raise ValueError(f"{key} 未找到或有同名项目，请填完整编号")
    return found[0]


def parameters(task, rule, spec, requested, overrides):
    recipe = requested or spec.name
    path = Path(recipe) if recipe.endswith(".json") else HERE / "recipes" / rule / (recipe + ".json")
    if not path.is_file() and (requested or task == "train"):
        raise ValueError(f"找不到训练方案 {path}")
    cfg = read(path) if path.is_file() else {}
    if not isinstance(cfg, dict) or cfg.pop("task", task) != task:
        raise ValueError("方案与任务不匹配")
    title = cfg.pop("title", spec.title)
    defaults, allowed = spec.parameters(task, rule)
    explicit = set(cfg)
    cfg = {**defaults, **cfg}
    for item in overrides:
        key, sep, value = item.partition("=")
        if not key or not sep:
            raise ValueError("--set 需要 KEY=VALUE")
        explicit.add(key)
        try:
            cfg[key] = json.loads(value)
        except json.JSONDecodeError:
            cfg[key] = value
    unknown = explicit - set(allowed) - {"name"}
    if unknown:
        raise ValueError(f"{task} 不支持参数 {', '.join(sorted(unknown))}")
    return cfg, explicit, title


# Each manifest is loaded once, even if it is both a checkpoint and a comparison.
SINGLE = ("dataset", "source", "split", "parent", "model", "opponent", "policy", "value", "openings",
          "played", "search", "mix", "holdout", "successors", "siblingReference")
MULTIPLE = ("solved", "teachers", "batches", "exclude", "compare")
INPUTS = {"dataset": ("prepare",), "source": ("collect",), "split": ("prepare",), "played": ("played",),
          "search": ("label",), "mix": ("mix",), "openings": ("openings",), "solved": ("solve",),
          "successors": ("successors",), "batches": ("selfplay",), "siblingReference": ("train",)}
NETWORKS = ("model", "opponent", "parent", "teachers", "compare", "policy", "value")


def references(task, rule, cfg):
    assets = {}

    def add(field, reference):
        if field in ("model", "opponent") and reference in ("mcts", "minimax", "random"):
            choices = ("mcts",) if task in ("label", "forecast", "calibrate") else ()
            if task == "web-duel" or task == "duel" and field == "opponent":
                choices = ("mcts", "minimax")
            if reference not in choices:
                raise ValueError(f"{field} 需要模型或支持的引擎")
            return reference
        key = resolve(reference)
        if not key.startswith(rule + "/"):
            raise ValueError(f"{field} 规则不一致 {key}")
        if key not in assets:
            assets[key] = manifest(key)
        source = assets[key]
        if source["status"] != "complete":
            raise ValueError(f"来源未完成 {key}")
        kinds = INPUTS.get(field, ("train", "export") if field in NETWORKS else ())
        if kinds and source["task"] not in kinds:
            raise ValueError(f"{field} 需要 {' 或 '.join(kinds)}，请检查 {key}")
        if field in NETWORKS and (task in ("web-duel", "duel", "selfplay", "label") or
                                  field == "teachers" and cfg["heads"] == "dual"):
            if source.get("network", {}).get("heads") != "dual":
                raise ValueError(f"{task} 需要双头模型，请检查 {key}")
        if field in ("played", "search", "mix", "solved", "successors", "siblingReference", "batches"):
            owner = source["config"].get("dataset")
            if (owner or field in ("successors", "siblingReference")) and owner != cfg["dataset"]:
                raise ValueError(f"{field} 与当前数据集不匹配 {key}")
        if field == "exclude":
            files = source.get("files", {})
            paths = any(Path(name).name == "openings.json" for name in files)
            labels = task in ("successors", "solve") and "positions.npz" in files
            if not (paths or labels or {"starts.json", "test.json", "games.jsonl"}.intersection(files)):
                raise ValueError(f"找不到需要隔离的棋谱或起点 {key}")
        return key

    for field in SINGLE:
        if field == "split" and task != "prepare":
            continue
        if field == "source" and task == "played":
            cfg["source"] = assets[cfg["dataset"]]["config"]["source"]
        if field in cfg:
            cfg[field] = add(field, cfg[field])
    for field in MULTIPLE:
        if field in cfg:
            if not isinstance(cfg[field], list):
                raise ValueError(f"{field} 需要 JSON 数组")
            cfg[field] = [add(field, k) for k in cfg[field]]
            if len(set(cfg[field])) != len(cfg[field]):
                raise ValueError(f"{field} 不能重复引用同一来源")

    # 迁移前五批自弈没有独立采样清单。只对可核实的原件补齐父资产。
    historical = [assets[k] for k in cfg.get("batches", []) if assets[k].get("imported")
                  and "sampling.json" not in assets[k]["files"]]
    if historical:
        profile = read(HERE / "imported-sampling.json").get(rule, {})
        for batch in historical:
            games = batch["files"].get("games.jsonl", {})
            origin = games.get("origin", [])
            identity = [origin[0], games.get("sha256")] if origin else []
            if profile.get("batches", {}).get(batch["id"]) != identity:
                raise ValueError(f"缺少可核实的历史采样清单 {batch['id']}")
        if profile["dataset"] != cfg["dataset"]:
            raise ValueError("历史自弈的原始分区为 " + profile["dataset"])
        for key, files in profile["exclude"].items():
            add("exclude", key)
            if not set(files).issubset(assets[key]["files"]):
                raise ValueError(f"历史排除文件不完整 {key}")
        cfg["historical"] = list(profile["exclude"])

    inherited = []
    if task == "prepare" and "split" in cfg:
        source = assets[cfg["split"]]["config"]
        if source.get("source") and source["source"] != cfg["source"]:
            raise ValueError("复用分区需要同一份教师棋谱")
        inherited.append(cfg["split"])
    elif task in ("selfplay", "mix", "solve", "successors", "openings") and not opening_diagnostic(cfg):
        inherited = [cfg["dataset"], *cfg.get("batches", [])]
    held = [k for ref in inherited for k in assets[ref]["config"].get("exclude", [])]
    if held:
        cfg["exclude"] = list(dict.fromkeys(add("exclude", k) for k in [*held, *cfg.get("exclude", [])]))
    if task == "prepare" and rule == "cross-lines" and "cross-lines/evaluations/holdout-001" not in cfg.get("exclude", []):
        raise ValueError("宫间分区需要隔离已登记的教师复核起点")
    return assets


def opening_diagnostic(cfg):
    return bool(cfg.get("plies")) and set(cfg["plies"]) <= {0, 1}


def validate_sources(task, cfg, explicit, assets):
    for key in cfg.get("exclude", []):
        for file in folder(key).rglob("openings.json"):
            rows = read_openings(file)
            if task == "prepare" and any(len(path) < 6 for path in rows):
                raise ValueError(f"训练隔离至少需要六手，不能使用首步诊断 {key}")
    if "holdout" in cfg:
        held = assets[cfg["holdout"]]
        if not {"test.json", "test.bin"}.issubset(held.get("files", {})):
            raise ValueError("外部检验需要含独立测试局面的留出集")
    split = cfg.get("split", "train")
    branches = []
    for key in cfg.get("solved", []):
        prev = assets[key]["config"]
        stored = read(folder(key) / "config.json")
        if stored.get("split") != split or prev.get("split", split) != split:
            raise ValueError(f"求解标签 {key} 不属于 {split} 分区")
        if stored.get("extra") or prev.get("extra"):
            branches.append(key)
        if task == "solve" and (cfg["extra"] or branches or prev.get("dataset") != cfg["dataset"] or "split" not in prev):
            raise ValueError("补算只接受同一数据集、同一分区的直接求解标签")
    if task == "successors" and branches:
        raise ValueError("派生局面需要可从原谱重放的直接求解标签")
    if task == "train" and branches and ("mix" in cfg or len(branches) > 1):
        raise ValueError("扩展分支与自弈分开训练，每次只能使用一组扩展分支")
    if task == "train" and "successors" in cfg:
        excluded = assets[cfg["successors"]]["config"].get("exclude", [])
        if any(key not in excluded for key in branches):
            raise ValueError("子局面标签需先排除混用的扩展分支")
        if "mix" in cfg:
            batches = assets[cfg["mix"]]["config"].get("batches")
            if not batches or not set(batches).issubset(excluded):
                raise ValueError("子局面标签需先排除混用的全部自弈批次")
    if task == "train" and "parent" in cfg:
        net = assets[cfg["parent"]].get("network", {})
        if any(net.get(name) != cfg[name] for name in ("width", "depth", "arch")):
            raise ValueError("微调来源的网络结构与配方不匹配")
    if task in ("match", "duel", "web-duel"):
        starts = folder(cfg["openings"]) / "openings.json"
        if not starts.is_file():
            raise ValueError(f"{cfg['openings']} 缺少换边起点 openings.json")
        if cfg["start"] + cfg["games"] // 2 > len(read_openings(starts, pairs=True)):
            raise ValueError("换边起点数不足")
    if task in ("parity", "forecast", "web-duel"):
        for field in ("model", "opponent"):
            source = assets.get(cfg.get(field))
            if source and source["task"] != "export":
                raise ValueError(f"{field} 需要已导出的模型")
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
        asset = assets[ref]
        if asset["task"] == "export":
            fixed = asset["config"]["role"]
            if role in explicit and cfg[role] != fixed:
                raise ValueError(f"{ref} 绑定 {fixed} 轮次，另选轮次请指定训练实验")
            cfg[role] = fixed
    if task == "evaluate" and cfg.get("webVisits") and any(
            assets[k]["task"] != "export" for k in [cfg["model"], *cfg.get("compare", [])]):
        raise ValueError("网页逐着复查需要已导出的模型")
    if task == "evaluate" and all(assets[k]["task"] == "export" for k in [cfg["model"], *cfg.get("compare", [])]):
        if "calibration" in explicit:
            raise ValueError("导出模型已绑定校准。重新校准请指定训练实验")
        cfg.pop("calibration")
    if task == "export" and assets[cfg["model"]]["task"] != "train":
        raise ValueError("导出需要指定训练实验")


def model_inputs(task, rule, cfg, assets):
    """Keep the per-head bindings. Exports override a shared default checkpoint."""
    bindings = {}

    def bind(field, key, role):
        if key not in assets:
            if task in ("duel", "web-duel") and "strategy" in TEACHERS[rule]:
                return {"engine": key, "strategy": TEACHERS[rule]["strategy"]}
            return {"engine": key}
        asset = assets[key]
        run, role, ref = checkpoint_ref(asset, role)
        item = dict(id=key, checkpoint=run["id"], role=role, epoch=ref["epoch"], sha256=ref["sha256"])
        if field in ("parent", "siblingReference") or task == "benchmark":
            return item
        if asset["task"] == "train" and task in ("export", "evaluate"):
            return dict(item, calibration=cfg["calibration"], calibratedBy=cfg["dataset"] + "/cal")
        spec = asset["config"]
        if "calibrationVector" in spec:
            return dict(item, calibration="vector", calibratedBy=key)
        source, report = calibration_report(asset, role, ref)
        method = "draw" if "draw" in report else "temperature" if "temperature" in report else "none"
        return dict(item, calibration=spec.get("calibration", method), calibratedBy=source)

    fields = ("policy", "value") if task in ("selfplay", "duel") else ("model",)
    for field in (*fields, "opponent", "parent", "siblingReference"):
        key = cfg.get(field, cfg.get("model") if field in fields else None)
        if key:
            role = "opponentRole" if field == "opponent" else "role"
            bindings[field] = bind(field, key, "best" if field == "siblingReference" else cfg.get(role, "best"))
    for field in ("teachers", "compare"):
        if field in cfg:
            bindings[field] = [bind(field, key, "best") for key in cfg[field]]
    if task == "duel":
        opponent = bindings["opponent"]
        for field in ("policy", "value"):
            player = bindings[field]
            if opponent.get("id") == player["id"] and opponent["role"] != player["role"]:
                raise ValueError("对比同一实验的不同轮次时，请先分别导出模型")
    return bindings


def build_plan(args):
    task = args.action
    if args.rule and args.key and args.rule != args.key:
        raise ValueError("参数中的规则不一致")
    rule = args.key or args.rule
    spec = check_task(rule, task)
    cfg, explicit, title = parameters(task, rule, spec, args.recipe, args.set)
    base = normalize(task, rule, spec, cfg, explicit)
    # Reject non-finite numbers in nested options before allocating a directory or taking a snapshot.
    try:
        json.dumps(cfg, allow_nan=False)
    except ValueError as exc:
        raise ValueError("任务参数不能包含非有限数值") from exc
    if task == "openings" and opening_diagnostic(cfg):
        if cfg.get("exclude"):
            raise ValueError("首步诊断覆盖所有对称类，不能排除指定开局")
        cfg.pop("seed", None)
        title = "空盘与首步诊断，不作独立检验"
    name = cfg.pop("name", base)
    name = getattr(args, "name", None) or name
    if not isinstance(name, str) or not isinstance(title, str):
        raise ValueError("任务名称和标题需要文本")
    # Validate the path component without looking for the next available ID.
    requested = getattr(args, "id", None)
    folder(f"{rule}/{spec.kind}/{requested or name}")
    if task == "export":
        export_identifier(rule, requested or name + "-001", cfg)
    assets = references(task, rule, cfg)
    validate_sources(task, cfg, explicit, assets)
    plan = dict(task=task, rule=rule, output=spec.kind, name=name, title=args.title or title,
                parents=list(assets), config=cfg)
    if task == "collect":
        plan["goals"] = {k: v * cfg["games"] // 100000 for k, v in TEACHERS[rule]["goals"].items()}
    if models := model_inputs(task, rule, cfg, assets):
        plan["models"] = models
    plan["roles"] = reference_roles(plan)
    if "dataset" in cfg:
        plan["partitions"] = partitions(assets[cfg["dataset"]])
    elif task == "prepare" and "split" in cfg:
        previous = partitions(assets[cfg["split"]])
        previous["added"] = [k for k in cfg.get("exclude", []) if k not in previous.get("exclude", [])]
        plan["reuse"] = previous
    if task == "train":
        plan["network"] = dict(encoding=GRAPH["encoding"], **{k: cfg[k] for k in ("arch", "width", "depth", "heads")})
    return plan
