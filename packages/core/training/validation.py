"""Pure parameter checks shared by the read-only plan and job submission."""
import re
from math import isfinite

from graph_spec import check_network

# 与单次原生 MCTS 的积分累加范围和网页 STRONGEST 保持一致。
MAX_ITERATIONS = 8_000_000
MAX_PLAYOUTS = 4_000_000
MAX_VISITS = 16_384
# 单次 search_batch 的槽位上限。CUDA 自弈可以交错处理两批。
SEARCH_BATCH = 512


def integer(cfg, key, low=1, high=None):
    value = cfg.get(key)
    if type(value) is not int or value < low or high is not None and value > high:
        raise ValueError(f"{key} 需要整数，范围 {low} 至 {high}" if high is not None else f"{key} 需要不小于 {low} 的整数")


def number(value):
    return type(value) in (float, int) and isfinite(value)


def export_identifier(rule, name, cfg):
    key = cfg.get("identifier", f"{rule}-{name}")
    if not isinstance(key, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", key) or key == "auto":
        raise ValueError("请用 identifier 指定模型名，限 64 位小写字母、数字、短横线或下划线，不能使用 auto")
    return key


def validate_budget(budget, label):
    if not isinstance(budget, dict):
        raise ValueError(f"{label} 需要搜索预算对象")
    engine = budget.get("engine")
    if "engine" in budget:
        if label == "budget":
            raise ValueError("混合采集不能固定 engine")
        integer(budget, "engine", 0, 1)
    if "minimaxChance" in budget:
        chance = budget["minimaxChance"]
        if label == "budget" or engine is not None or not number(chance) or not 0 <= chance <= 1:
            raise ValueError(f"{label} 只在混合对战中支持 0 至 1 的 minimaxChance")
    phases = [budget]
    if label == "budget" or "after" in budget or "late" in budget:
        integer(budget, "after", 0, 81)
        if not isinstance(budget.get("late"), dict):
            raise ValueError(f"{label} 缺少后期预算 late")
        phases.append(budget["late"])
    for i, phase in enumerate(phases):
        unknown = set(phase) - {"depth", "iterations"}
        if not i:
            unknown -= {"engine", "minimaxChance", "after", "late"}
        if unknown:
            raise ValueError(f"{label} 未知预算参数 {', '.join(sorted(unknown))}")
        if engine != 1:
            integer(phase, "depth", 1, 81)
        if engine != 0:
            integer(phase, "iterations", 1, MAX_ITERATIONS)


def validate_search(task, cfg):
    for key in ("workers", "games", "ms", "count", "per_stage"):
        if key in cfg:
            integer(cfg, key)
    if task in ("match", "web-duel", "duel"):
        integer(cfg, "start", 0)
        if cfg["games"] % 2:
            raise ValueError("换边对战需要偶数局 games")
    if task == "match":
        for key in ("first", "second"):
            validate_budget(cfg[key], key)
    if task == "label":
        integer(cfg, "visits", 1, MAX_PLAYOUTS if cfg["model"] == "mcts" else 4096)
        integer(cfg, "extra", 0, MAX_ITERATIONS)
        if "search" in cfg and cfg["model"] == "mcts":
            raise ValueError("复查旧搜索策略需要双头网络")
    if task == "solve":
        if cfg["split"] not in ("train", "val", "cal", "test"):
            raise ValueError("求解分区无效")
        integer(cfg, "cap", 1, 2_000_000_000)
        integer(cfg, "min_remaining", 1, 81)
        integer(cfg, "remaining", cfg["min_remaining"], 81)
        integer(cfg, "low", 0, 80)
        integer(cfg, "high", cfg["low"], 80)
        integer(cfg, "extra", 0, 255)
        if cfg["extra"] and cfg["split"] != "train":
            raise ValueError("只对训练集派生分支")
    if task in ("selfplay", "duel"):
        integer(cfg, "visits", 1, 2048 if task == "selfplay" else 4096)
        pipelined = task == "selfplay" and cfg["device"] == "cuda"
        integer(cfg, "batch", 1, SEARCH_BATCH * (2 if pipelined else 1))
        for key in ("cpuct", "opp_cpuct"):
            if key in cfg and not (number(cfg[key]) and 0 < cfg[key] <= 10):
                raise ValueError(f"{key} 超出范围")
        if task == "selfplay":
            integer(cfg, "until", 0, 81)
            for key, limit in (("noise", 1), ("temperature", 5)):
                if not number(cfg[key]) or not 0 <= cfg[key] <= limit:
                    raise ValueError(f"{key} 超出范围")
        else:
            integer(cfg, "opp_visits", 1, 4096)
            integer(cfg, "depth", 1, 32)
            integer(cfg, "iterations", 1, MAX_ITERATIONS)
    if task == "openings" and "plies" in cfg:
        plies = cfg["plies"]
        if not isinstance(plies, list) or not plies or not all(type(p) is int for p in plies):
            raise ValueError("plies 需要非空整数数组")
        if set(plies) <= {0, 1}:
            if len(plies) != len(set(plies)):
                raise ValueError("首步诊断起点不能重复")
        elif not all(6 <= p < 60 for p in plies):
            raise ValueError("起点长度需为 6 至 59，空盘与首步需单独诊断")


def validate_training(rule, cfg):
    check_network(rule, cfg)
    if "successorSamples" in cfg or "successorWeight" in cfg or "successors" in cfg:
        samples, weight = cfg.get("successorSamples", 1), cfg.get("successorWeight", 1)
        if (not cfg.get("successors") or type(samples) is not int or samples < 1 or
                not number(weight) or weight <= 0):
            raise ValueError("successors 需要独立的价值标签、正整数采样量和正权重")
    if "siblingWeight" in cfg:
        samples, weight, batch = cfg.get("successorSamples"), cfg["siblingWeight"], cfg["batch"]
        if (not cfg.get("successors") or not samples or samples % 2 or type(batch) is not int or
                batch <= 0 or batch % 2 or not number(weight) or weight < 0):
            raise ValueError("siblingWeight 需要 successors、偶数 successorSamples 和批大小，以及非负权重")
    if "siblingReference" in cfg and ("siblingWeight" not in cfg or
            not isinstance(cfg["siblingReference"], str) or not cfg["siblingReference"]):
        raise ValueError("siblingReference 需要训练实验编号和 siblingWeight")
    decay = cfg.get("emaDecay", 0)
    if not number(decay) or not 0 <= decay < 1:
        raise ValueError("emaDecay 须大于等于 0 且小于 1，0 表示关闭")
    distill = cfg.get("distill", 0)
    if bool(cfg.get("teachers")) != bool(distill) or not number(distill) or not 0 <= distill <= 1:
        raise ValueError("蒸馏请同时指定 teachers 和 0 到 1 之间的 distill")
    for option, source in (("mixPolicy", "mix"), ("mixValue", "mix"), ("saveDrawWeight", "solved"),
                           ("optimalWeight", "solved")):
        if option in cfg and (not cfg.get(source) or not number(cfg[option]) or cfg[option] < 0):
            raise ValueError(f"{option} 需要 {source} 数据和非负权重")
    if cfg["heads"] == "value":
        if cfg.get("solved") or cfg.get("search") or cfg.get("mix"):
            raise ValueError("逐着求解、重搜与自弈分布需要双头训练")
        cfg.pop("played", None)
        if isinstance(cfg["rates"], list) and len(cfg["rates"]) > 1:
            cfg["rates"] = cfg["rates"][-1:]
    if cfg["heads"] == "dual" and not cfg.get("played"):
        raise ValueError("双头训练需要实着标签 played")
    for key in ("epochs", "batch"):
        integer(cfg, key)
    for key in ("weight", "valueWeight", "selectionValue"):
        if key in cfg and not (number(cfg[key]) and cfg[key] >= 0):
            raise ValueError(f"{key} 需要有限的非负数")
    values = cfg["rates"]
    if isinstance(values, list):
        if len(values) != (2 if cfg["heads"] == "dual" else 1):
            raise ValueError("rates 数量和训练输出头不匹配")
    else:
        values = [values]
    if not all(number(v) and v > 0 for v in values):
        raise ValueError("rates 需要正的学习率")


def normalize(task, rule, spec, cfg, explicit):
    base = spec.name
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
        if not number(chance) or not 0 <= chance <= 1:
            raise ValueError("minimaxChance 应在 0 到 1 之间")
        if type(cfg["seed"]) is not int or not 0 <= cfg["seed"] < 2**32 - games:
            raise ValueError("无效采样种子")
        if "budget" in cfg:
            validate_budget(cfg["budget"], "budget")
    if task == "web-duel" and "level" in cfg:
        if "ms" in explicit:
            raise ValueError("网页换边对战请选择固定档位 level 或每手限时 ms")
        if not isinstance(cfg["level"], str) or not cfg["level"].strip():
            raise ValueError("level 需要指定档位名")
        cfg.pop("ms")
    validate_search(task, cfg)
    if task in ("evaluate", "forecast") and cfg["split"] not in ("val", "test"):
        raise ValueError("评测分区应为 val 或 test")
    if task == "calibrate":
        cfg.update(model="mcts", split="cal", preset=False, calibration=False, limits=[1000, 10000, 100000])
    if task == "forecast":
        cfg.setdefault("limits", [10000] if cfg["model"] == "mcts" else [1])
        if cfg["model"] != "mcts":
            cfg.pop("calibration")
        elif type(cfg["calibration"]) is not bool:
            raise ValueError("calibration 需要 true 或 false")
    if task == "evaluate" and ("webVisits" in cfg or "workers" in cfg):
        visits = cfg.get("webVisits")
        if (not isinstance(visits, list) or not visits
                or any(type(n) is not int or n != 0 and not 4 <= n <= MAX_VISITS for n in visits)
                or len(set(visits)) != len(visits)):
            raise ValueError("webVisits 访问量为 0 或 4 至 16384，不能重复")
        if not cfg.setdefault("children", True):
            raise ValueError("网页逐着复查需要 children")
        cfg.setdefault("workers", 2)
    if task == "evaluate" and "children" in cfg:
        if type(cfg["children"]) is not bool or cfg["children"] and (
            not cfg.get("solved") or cfg["split"] not in ("val", "test") or cfg.get("holdout")
        ):
            raise ValueError("children 只对 val 或 test 的 solved 逐着标签进行落子后评估")
    if cfg.get("holdout") and cfg["split"] != "test":
        raise ValueError("外部检验集只可用于 test，验证阶段请去掉 holdout")
    if task == "openings" and type(cfg.get("balanced", False)) is not bool:
        raise ValueError("balanced 需要 true 或 false")
    missing = [k for k in spec.inputs if cfg.get(k) is None or cfg[k] == "" or cfg[k] == []]
    if missing:
        raise ValueError(f"{task} 缺少输入 {', '.join(missing)}")
    if task == "train":
        validate_training(rule, cfg)
    for field in ("samples", "patience", "branches"):
        if field in cfg:
            integer(cfg, field, 0)
    if "seed" in cfg:
        integer(cfg, "seed", 0, 2**32-1)
    for field in ("reuse", "tactics", "opp_reuse", "capture", "amp", "preset"):
        if field in cfg and type(cfg[field]) is not bool:
            raise ValueError(f"{field} 需要 true 或 false")
    for field in ("limits", "sizes"):
        if field in cfg and (not isinstance(cfg[field], list) or not cfg[field]
                             or any(type(n) is not int or n < 1 for n in cfg[field])):
            raise ValueError(f"{field} 需要正整数数组")
    if "limits" in cfg:
        maximum = MAX_PLAYOUTS if cfg["model"] == "mcts" else MAX_VISITS
        if max(cfg["limits"]) > maximum:
            raise ValueError(f"limits 每档不能超过 {maximum}")
    for field in ("role", "opponentRole"):
        if field in cfg and cfg[field] not in ("best", "last"):
            raise ValueError(f"{field} 需要 best 或 last")
    if task in ("export", "evaluate") and cfg.get("calibration") not in ("temperature", "draw", "none"):
        raise ValueError("校准方式应为 temperature、draw 或 none")
    if task == "export":
        for field in ("label", "description"):
            if field in cfg and (not isinstance(cfg[field], str) or not cfg[field].strip()):
                raise ValueError(f"{field} 需要非空文本")
    if task == "prepare":
        if "exclude" in cfg and not isinstance(cfg["exclude"], list):
            raise ValueError("exclude 需要 JSON 数组")
        base = cfg["sampling"]
        if base not in ("sampled", "dense"):
            raise ValueError("采样方式须为 sampled 或 dense")
    return base
